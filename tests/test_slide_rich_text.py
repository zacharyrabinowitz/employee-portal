import contextlib
import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

with patch("threading.Thread.start"):
    import app as portal


class SlideRichTextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.temp.name) / "portal.db")
        db = sqlite3.connect(self.db_path)
        db.executescript(Path("schema.sql").read_text(encoding="utf-8"))
        self.admin_id = db.execute(
            "INSERT INTO employees (name, email, role, status) VALUES ('Admin', 'admin@example.test', 'Admin', 'Active')"
        ).lastrowid
        self.employee_id = db.execute(
            "INSERT INTO employees (name, email, role, status) VALUES ('Employee', 'employee@example.test', 'Employee', 'Active')"
        ).lastrowid
        self.module_id = db.execute(
            "INSERT INTO training_modules (title) VALUES ('Training')"
        ).lastrowid
        self.slide_id = db.execute(
            "INSERT INTO training_slides (module_id, image_path) VALUES (?, '')",
            (self.module_id,),
        ).lastrowid
        self.element_id = db.execute(
            "INSERT INTO slide_elements (slide_id, element_type, content) VALUES (?, 'text', ?)",
            (self.slide_id, "First line\nSecond line"),
        ).lastrowid
        db.commit()
        db.close()
        self.old_db_path = portal.DB_PATH
        self.old_testing = portal.app.config["TESTING"]
        portal.DB_PATH = self.db_path
        portal.app.config["TESTING"] = True
        self.client = portal.app.test_client()
        with self.client.session_transaction() as session:
            session.update(user_id=self.admin_id, role="Admin", name="Admin")

    def tearDown(self):
        portal.DB_PATH = self.old_db_path
        portal.app.config["TESTING"] = self.old_testing
        self.temp.cleanup()

    def test_rich_text_round_trip_and_duplicate(self):
        editor = self.client.get(f"/admin/training/slides/{self.slide_id}/edit")
        self.assertIn(b"First line\nSecond line", editor.data)
        response = self.client.post(
            f"/admin/training/slides/elements/{self.element_id}/update",
            json={
                "content": "First bold\nSecond\nBullet",
                "rich_content": (
                    "<div>First <b>bold</b></div><div>Second</div>"
                    "<ul><li>Bullet</li></ul><img src=x onerror=alert(1)>"
                    "<script>alert(1)</script>"
                ),
            },
        )
        self.assertEqual(response.status_code, 200)
        with contextlib.closing(sqlite3.connect(self.db_path)) as db:
            content, rich_content = db.execute(
                "SELECT content, rich_content FROM slide_elements WHERE id = ?",
                (self.element_id,),
            ).fetchone()
        self.assertEqual(content, "First bold\nSecond\nBullet")
        self.assertIn("<b>bold</b>", rich_content)
        self.assertIn("<ul><li>Bullet</li></ul>", rich_content)
        self.assertNotIn("<script", rich_content)
        self.assertNotIn("<img", rich_content)
        self.assertNotIn("onerror", rich_content)
        preview = self.client.get(f"/admin/training/{self.module_id}/preview")
        self.assertEqual(preview.status_code, 200)
        self.assertIn(b"<b>bold</b>", preview.data)
        self.assertNotIn(b"<script>alert(1)</script>", preview.data)
        self.assertEqual(
            self.client.post(f"/admin/training/slides/{self.slide_id}/duplicate").status_code,
            302,
        )
        with contextlib.closing(sqlite3.connect(self.db_path)) as db:
            duplicate = db.execute(
                "SELECT rich_content FROM slide_elements WHERE id != ?", (self.element_id,)
            ).fetchone()
        self.assertEqual(duplicate[0], rich_content)

    def test_limits_and_permissions(self):
        url = f"/admin/training/slides/elements/{self.element_id}/update"
        self.assertEqual(
            self.client.post(url, json={"content": "x", "rich_content": "x" * 40001}).status_code,
            400,
        )
        with self.client.session_transaction() as session:
            session.update(user_id=self.employee_id, role="Employee", name="Employee")
        self.assertEqual(
            self.client.post(url, json={"content": "changed", "rich_content": "<b>changed</b>"}).status_code,
            302,
        )
        with contextlib.closing(sqlite3.connect(self.db_path)) as db:
            value = db.execute(
                "SELECT content FROM slide_elements WHERE id = ?", (self.element_id,)
            ).fetchone()[0]
        self.assertEqual(value, "First line\nSecond line")

    def test_migration_adds_column_without_changing_text(self):
        legacy_path = str(Path(self.temp.name) / "legacy.db")
        legacy_schema = Path("schema.sql").read_text(encoding="utf-8").replace(
            "    rich_content TEXT,\n", ""
        )
        with contextlib.closing(sqlite3.connect(legacy_path)) as db:
            db.executescript(legacy_schema)
            module_id = db.execute("INSERT INTO training_modules (title) VALUES ('Training')").lastrowid
            slide_id = db.execute(
                "INSERT INTO training_slides (module_id, image_path) VALUES (?, '')", (module_id,)
            ).lastrowid
            element_id = db.execute(
                "INSERT INTO slide_elements (slide_id, element_type, content) VALUES (?, 'text', ?)",
                (slide_id, "First line\nSecond line"),
            ).lastrowid
            db.commit()
        with patch.object(portal.db_migrate, "DB_PATH", legacy_path):
            with contextlib.redirect_stdout(io.StringIO()):
                portal.db_migrate.migrate()
                portal.db_migrate.migrate()
        with contextlib.closing(sqlite3.connect(legacy_path)) as db:
            content, rich = db.execute(
                "SELECT content, rich_content FROM slide_elements WHERE id = ?", (element_id,)
            ).fetchone()
        self.assertEqual(content, "First line\nSecond line")
        self.assertIsNone(rich)


if __name__ == "__main__":
    unittest.main()
