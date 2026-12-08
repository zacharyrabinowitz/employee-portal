import contextlib
import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

with patch("threading.Thread.start"):
    import app as portal


class CaptionRichTextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = str(Path(self.temp.name) / "portal.db")
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            db.executescript(Path("schema.sql").read_text(encoding="utf-8"))
            self.admin = db.execute("INSERT INTO employees (name, email, role, status) VALUES ('Admin', 'a@example.test', 'Admin', 'Active')").lastrowid
            self.employee = db.execute("INSERT INTO employees (name, email, role, status) VALUES ('Employee', 'e@example.test', 'Employee', 'Active')").lastrowid
            self.module = db.execute("INSERT INTO training_modules (title) VALUES ('Training')").lastrowid
            self.slide = db.execute("INSERT INTO training_slides (module_id, image_path, caption) VALUES (?, '', ?)", (self.module, "First\n<script>old</script>")).lastrowid
            db.execute("INSERT INTO training_assignments (employee_id, module_id) VALUES (?, ?)", (self.employee, self.module))
            db.commit()
        self.old_path, self.old_testing = portal.DB_PATH, portal.app.config["TESTING"]
        portal.DB_PATH = self.path
        portal.app.config["TESTING"] = True
        self.client = portal.app.test_client()
        self.login(self.admin, "Admin")

    def tearDown(self):
        portal.DB_PATH = self.old_path
        portal.app.config["TESTING"] = self.old_testing
        self.temp.cleanup()

    def login(self, user_id, role):
        with self.client.session_transaction() as session:
            session.update(user_id=user_id, role=role, name=role)

    def row(self, slide_id):
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            return db.execute("SELECT caption, rich_caption, video_url FROM training_slides WHERE id = ?", (slide_id,)).fetchone()

    def test_legacy_edit_sanitize_view_and_duplicate(self):
        preview = self.client.get(f"/admin/training/{self.module}/preview")
        self.assertIn(b"First\n&lt;script&gt;old&lt;/script&gt;", preview.data)
        self.client.post(f"/admin/training/slides/{self.slide}/caption", data={
            "caption": "First bold\nList", "rich_caption": "<div>First <b>bold</b></div><ul><li>List</li></ul><img src=x onerror=alert(1)>"
        })
        caption, rich, _ = self.row(self.slide)
        self.assertEqual(caption, "First bold\nList")
        self.assertEqual(rich, "<div>First <b>bold</b></div><ul><li>List</li></ul>")
        admin = self.client.get(f"/admin/training/{self.module}")
        self.assertIn(b"<b>bold</b>", admin.data)
        self.assertIn(b"data-caption-editor", admin.data)
        self.client.post(f"/admin/training/slides/{self.slide}/duplicate")
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            duplicate = db.execute("SELECT id FROM training_slides WHERE id != ?", (self.slide,)).fetchone()[0]
        self.assertEqual(self.row(duplicate)[1], rich)
        self.login(self.employee, "Employee")
        employee_view = self.client.get(f"/employee/training/{self.module}")
        self.assertIn(b"<b>bold</b>", employee_view.data)
        self.assertNotIn(b"onerror=alert(1)", employee_view.data)

    def test_upload_and_video_link_and_plain_fallback(self):
        response = self.client.post(f"/admin/training/{self.module}/slides", data={
            "slides": [(io.BytesIO(b"image1"), "one.png"), (io.BytesIO(b"image2"), "two.png")],
            "slide_captions": ["One", "Two"], "slide_rich_captions": ["<b>One</b>", "<i>Two</i>"]
        })
        self.assertEqual(response.status_code, 302)
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            rows = db.execute("SELECT caption, rich_caption FROM training_slides WHERE id != ? ORDER BY id", (self.slide,)).fetchall()
        self.assertEqual(rows, [("One", "<b>One</b>"), ("Two", "<i>Two</i>")])
        self.client.post(f"/admin/training/{self.module}/slides/video-link", data={
            "video_url": "https://youtu.be/abcd1234", "caption": "Video", "rich_caption": "<u>Video</u>"
        })
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            video = db.execute("SELECT id FROM training_slides WHERE media_kind = 'video_link'").fetchone()[0]
        self.client.post(f"/admin/training/slides/{video}/duplicate")
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            duplicate = db.execute("SELECT id FROM training_slides WHERE media_kind = 'video_link' AND id != ?", (video,)).fetchone()[0]
        self.assertEqual(self.row(video), self.row(duplicate))
        self.client.post(f"/admin/training/slides/{video}/caption", data={"caption": "Plain\ntext"})
        self.assertEqual(self.row(video)[:2], ("Plain\ntext", None))

    def test_limits_permissions_and_create(self):
        response = self.client.post(f"/admin/training/slides/{self.slide}/caption", data={"caption": "x" * 4001}, follow_redirects=True)
        self.assertIn(b"Caption is too long", response.data)
        self.assertEqual(self.row(self.slide)[0], "First\n<script>old</script>")
        response = self.client.post("/admin/training/create", data={"title": "New", "slides": (io.BytesIO(b"image"), "new.png"), "slide_captions": "New", "slide_rich_captions": "<b>New</b>"})
        self.assertEqual(response.status_code, 302)
        with contextlib.closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT rich_caption FROM training_slides WHERE caption = 'New'").fetchone()[0], "<b>New</b>")
        self.login(self.employee, "Employee")
        self.client.post(f"/admin/training/slides/{self.slide}/caption", data={"caption": "Unauthorized", "rich_caption": "<b>Unauthorized</b>"})
        self.assertEqual(self.row(self.slide)[0], "First\n<script>old</script>")

    def test_migration_preserves_caption(self):
        legacy = str(Path(self.temp.name) / "legacy.db")
        schema = Path("schema.sql").read_text(encoding="utf-8").replace("    rich_caption TEXT,\n", "")
        with contextlib.closing(sqlite3.connect(legacy)) as db:
            db.executescript(schema)
            module = db.execute("INSERT INTO training_modules (title) VALUES ('Training')").lastrowid
            db.execute("INSERT INTO training_slides (module_id, image_path, caption) VALUES (?, '', 'Legacy')", (module,))
            db.commit()
        with patch.object(portal.db_migrate, "DB_PATH", legacy), contextlib.redirect_stdout(io.StringIO()):
            portal.db_migrate.migrate()
            portal.db_migrate.migrate()
        with contextlib.closing(sqlite3.connect(legacy)) as db:
            self.assertEqual(db.execute("SELECT caption, rich_caption FROM training_slides").fetchone(), ("Legacy", None))


if __name__ == "__main__":
    unittest.main()
