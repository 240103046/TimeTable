"""Approval before publishing (US19/US20), working days (US9) and published-only reports (US28/US30).
Reuses the fixture of test_scheduling.py."""
import unittest

import test_scheduling as _base


class StoryTests(_base.SchedulingTests):
    def test_only_an_approved_unchanged_draft_can_be_published(self):
        self.assertEqual(self.generate().status_code, 200)
        blocked = self.request("POST", "/conflicts/publish")
        self.assertEqual(blocked.status_code, 400)
        self.assertEqual(blocked.json()["detail"], "Only approved drafts can be published")
        self.assertEqual(self.request("POST", "/conflicts/approve").status_code, 200)
        self.assertTrue(self.request("GET", "/conflicts/grid").json()["approved"])
        entry = self.request("GET", "/generator/entries").json()[0]
        self.assertEqual(self.request("DELETE", f"/conflicts/entries/{entry['id']}").status_code, 200)
        self.assertEqual(self.request("POST", "/conflicts/publish").status_code, 400)

    def test_generator_uses_working_days_only(self):
        saved = self.request("PUT", "/constraints/working_days",
                             json={"is_active": True, "config": {"days": ["Tue"]}})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(self.generate().status_code, 200)
        self.assertEqual({e["day"] for e in self.request("GET", "/generator/entries").json()}, {"Tue"})

    def test_reports_ignore_an_unpublished_draft(self):
        self.assertEqual(self.generate().status_code, 200)
        for path in ("/dashboard/teacher-workload", "/dashboard/room-utilization"):
            self.assertEqual(self.request("GET", path).json(), [])


for _name in dir(_base.SchedulingTests):
    if _name.startswith("test_") and _name not in StoryTests.__dict__:
        setattr(StoryTests, _name, None)

if __name__ == "__main__":
    unittest.main()
