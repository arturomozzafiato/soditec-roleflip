"""
SoDiTEC x RoleFlip — Automated Feature Demo Recorder (`scripts/record-feature-demo.py`)

Walks through all public & authenticated pages of RoleFlip and records:
  1. A 1280x720 WebM demo video (`artifacts/demo_recording.webm`)
  2. High-res PNG screenshots of every key screen (`artifacts/screenshots/*.png`)
     ready to embed into the Hackathon Dossier and Canva Pitch Deck!

Usage:
  # Against local demo server (`npm run demo`):
  python scripts/record-feature-demo.py --base-url http://127.0.0.1:3167

  # Against live production deployment:
  python scripts/record-feature-demo.py --base-url https://roleflip.trinhnhatminh.id.vn

Requirements:
  pip install playwright
  playwright install chromium
"""

from __future__ import annotations

import argparse
import os
import time
from pathlib import Path

from playwright.sync_api import sync_playwright


def smooth_scroll(page, target_y: int, steps: int = 12, delay: float = 0.08) -> None:
    current = page.evaluate("window.scrollY")
    delta = (target_y - current) / max(1, steps)
    for i in range(1, steps + 1):
        page.evaluate(f"window.scrollTo(0, {int(current + delta * i)})")
        time.sleep(delay)


def capture_scene(page, name: str, out_dir: Path, wait_sec: float = 1.5) -> None:
    time.sleep(wait_sec)
    path = out_dir / f"{name}.png"
    page.screenshot(path=str(path), full_page=False)
    print(f"[captured] {path}")


def run_demo(base_url: str, out_dir: Path, teacher_code: str | None) -> None:
    base = base_url.rstrip("/")
    shots_dir = out_dir / "screenshots"
    video_dir = out_dir / "video"
    shots_dir.mkdir(parents=True, exist_ok=True)
    video_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 1280, "height": 720},
            record_video_dir=str(video_dir),
            record_video_size={"width": 1280, "height": 720},
        )
        page = context.new_page()

        # Scene 1: Home Page + Sâu Fein Hero + Sâu-Đi-Teach Slogan
        print("[Scene 1] Home & Sâu Fein Hero...")
        page.goto(f"{base}/", wait_until="networkidle", timeout=30000)
        capture_scene(page, "01_home_hero", shots_dir, 1.5)
        smooth_scroll(page, 500)
        capture_scene(page, "02_home_courses", shots_dir, 1.0)
        smooth_scroll(page, 0)

        # Open Sâu Fein Liquid Glass Assistant
        fein_btn = page.locator("button:has-text('Fein'), button[aria-label*='Fein']").first
        if fein_btn.count() > 0:
            fein_btn.click()
            capture_scene(page, "03_sau_fein_liquid_glass", shots_dir, 1.5)
            page.keyboard.press("Escape")
            time.sleep(0.6)

        # Scene 2: Courses Catalog
        print("[Scene 2] Courses Catalog...")
        page.goto(f"{base}/courses", wait_until="networkidle", timeout=30000)
        capture_scene(page, "04_courses_catalog", shots_dir, 1.5)

        # Try opening first course & first lesson if available
        first_course = page.locator("a[href^='/courses/']").first
        if first_course.count() > 0:
            first_course.click()
            page.wait_for_load_state("networkidle", timeout=20000)
            capture_scene(page, "05_course_detail", shots_dir, 1.5)

            first_lesson = page.locator("a[href^='/learn/']").first
            if first_lesson.count() > 0:
                first_lesson.click()
                page.wait_for_load_state("networkidle", timeout=25000)
                capture_scene(page, "06_learn_whiteboard_60fps", shots_dir, 2.0)

        # Scene 3: Login & HUST SSO
        print("[Scene 3] Login & HUST SSO...")
        page.goto(f"{base}/login", wait_until="networkidle", timeout=20000)
        capture_scene(page, "07_login_hust_sso", shots_dir, 1.2)

        # Scene 4: Teacher Area (if teacher_code provided)
        if teacher_code:
            print("[Scene 4] Authenticating as Teacher...")
            page.request.post(
                f"{base}/api/teacher/auth",
                data={"code": teacher_code},
            )
            for route, shot_name in [
                ("/teacher", "08_teacher_dashboard"),
                ("/teacher/ai-course", "09_teacher_ai_course_studio"),
                ("/teacher/instructor", "10_teacher_instructor_hub"),
                ("/teacher/libraries", "11_teacher_libraries"),
            ]:
                page.goto(f"{base}{route}", wait_until="networkidle", timeout=25000)
                capture_scene(page, shot_name, shots_dir, 1.5)

        # Scene 5: My Reports
        print("[Scene 5] Student Reports...")
        page.goto(f"{base}/my-reports", wait_until="networkidle", timeout=20000)
        capture_scene(page, "12_my_reports", shots_dir, 1.2)

        video_path = page.video.path() if page.video else None
        context.close()
        browser.close()

        if video_path and Path(video_path).exists():
            final_video = out_dir / "roleflip_feature_demo.webm"
            Path(video_path).replace(final_video)
            print(f"\n[DONE] Video saved to: {final_video}")
        print(f"[DONE] Screenshots saved to: {shots_dir}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Record automated RoleFlip feature demo video & screenshots.")
    parser.add_argument("--base-url", default="http://127.0.0.1:3167")
    parser.add_argument("--out-dir", type=Path, default=Path("artifacts/demo"))
    parser.add_argument("--teacher-code", default=os.environ.get("ROLEFLIP_TEACHER_CODE", ""))
    args = parser.parse_args()
    run_demo(args.base_url, args.out_dir, args.teacher_code or None)
