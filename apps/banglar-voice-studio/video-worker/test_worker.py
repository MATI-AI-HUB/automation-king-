#!/usr/bin/env python3
"""Unit & real-FFmpeg smoke tests for Banglar Voice decoupled Python video worker."""

import datetime as dt
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import worker


class CaptionAndRescueTests(unittest.TestCase):
    def test_transcription_ends_too_early_rescues_from_script(self):
        script = "ঢাকায় আজ সকালে অর্থনীতি নিয়ে বিশেষ বৈঠক অনুষ্ঠিত হয়েছে।"
        truncated_whisper = [{"start": 0.0, "end": 4.0, "text": "wrong words"}]
        plan = worker.build_script_aligned_captions(script, 20.0, whisper_segments=truncated_whisper)
        self.assertTrue(plan.rescued)
        self.assertIn("Transcription ends too early", plan.rescue_reason or "")
        self.assertGreaterEqual(plan.cues[-1].end, 19.9)
        joined = " ".join(c.text for c in plan.cues)
        self.assertEqual(joined, script)
        self.assertNotIn("wrong words", joined)

    def test_full_whisper_timing_keeps_approved_script_words(self):
        script = "বাংলাদেশের রপ্তানি আয় নতুন উচ্চতায় পৌঁছেছে বলে জানিয়েছেন কর্মকর্তারা।"
        full_whisper = [{"start": 0.2, "end": 9.8, "text": "garbled whisper output"}]
        plan = worker.build_script_aligned_captions(script, 10.0, whisper_segments=full_whisper)
        self.assertFalse(plan.rescued)
        self.assertAlmostEqual(plan.cues[0].start, 0.2, places=2)
        self.assertEqual(" ".join(c.text for c in plan.cues), script)

    def test_caption_margin_v_env_override_and_default(self):
        prev = os.environ.pop("VIDEO_CAPTION_MARGIN_V", None)
        try:
            self.assertEqual(worker.resolve_caption_margin_v(1920), 590)
            os.environ["VIDEO_CAPTION_MARGIN_V"] = "640"
            self.assertEqual(worker.resolve_caption_margin_v(1920), 640)
            with tempfile.TemporaryDirectory() as td:
                ass_path = Path(td) / "test.ass"
                cues = [worker.CaptionCue(0.0, 2.0, "পরীক্ষামূলক ক্যাপশন")]
                worker.write_ass_subtitles(cues, ass_path, play_res_x=1080, play_res_y=1920)
                content = ass_path.read_text(encoding="utf-8")
                self.assertIn(",640,1", content)
        finally:
            if prev is not None:
                os.environ["VIDEO_CAPTION_MARGIN_V"] = prev
            else:
                os.environ.pop("VIDEO_CAPTION_MARGIN_V", None)


class VisualSourcingAndLicenseTests(unittest.TestCase):
    def test_license_gate_cc_by_sa_opt_in(self):
        self.assertTrue(worker.is_license_allowed("CC0", allow_sa=False))
        self.assertTrue(worker.is_license_allowed("Public Domain", allow_sa=False))
        self.assertTrue(worker.is_license_allowed("CC BY 4.0", allow_sa=False))
        self.assertFalse(worker.is_license_allowed("CC BY-SA 4.0", allow_sa=False))
        self.assertTrue(worker.is_license_allowed("CC BY-SA 4.0", allow_sa=True))
        self.assertFalse(worker.is_license_allowed("CC BY-NC 4.0", allow_sa=True))

    def test_sensitive_story_blocks_portrait_lookup(self):
        called = False

        def fake_fetcher(_url, headers=None):
            nonlocal called
            called = True
            return {}

        res = worker.fetch_wikidata_portrait(
            "Example Person",
            story_text="Breaking: attack leaves several casualties",
            fetcher=fake_fetcher,
        )
        self.assertIsNone(res)
        self.assertFalse(called)

    def test_multi_source_collector_uses_wikimedia_nasa_and_filters_licenses(self):
        def fake_fetcher(url, headers=None):
            if "commons.wikimedia.org" in url:
                return {
                    "query": {
                        "pages": {
                            "1": {
                                "title": "File:Dhaka.jpg",
                                "imageinfo": [
                                    {
                                        "mime": "image/jpeg",
                                        "url": "https://upload.wikimedia.org/wikipedia/commons/d/dhaka.jpg",
                                        "extmetadata": {
                                            "LicenseShortName": {"value": "CC BY 4.0"},
                                            "Artist": {"value": "Test Author"},
                                        },
                                    }
                                ],
                            },
                            "2": {
                                "title": "File:Restricted.jpg",
                                "imageinfo": [
                                    {
                                        "mime": "image/jpeg",
                                        "url": "https://upload.wikimedia.org/wikipedia/commons/r/res.jpg",
                                        "extmetadata": {
                                            "LicenseShortName": {"value": "CC BY-SA 4.0"},
                                            "Artist": {"value": "Blocked Author"},
                                        },
                                    }
                                ],
                            },
                        }
                    }
                }
            if "images-api.nasa.gov" in url:
                return {
                    "collection": {
                        "items": [
                            {
                                "links": [{"href": "https://images-assets.nasa.gov/image/earth/thumb.jpg"}],
                                "data": [{"title": "Earth View", "nasa_id": "earth"}],
                            }
                        ]
                    }
                }
            return {}

        candidates = worker.collect_visual_candidates("dhaka skyline", allow_sa=False, fetcher=fake_fetcher)
        sources = {c.source for c in candidates}
        self.assertIn("wikimedia", sources)
        self.assertIn("nasa", sources)
        self.assertEqual(len([c for c in candidates if c.source == "wikimedia"]), 1)

    def test_wikipedia_en_bn_and_safe_url_guard(self):
        def fake_wiki(url, headers=None):
            if "bn.wikipedia.org" in url:
                return {
                    "query": {
                        "pages": {
                            "10": {
                                "title": "ঢাকা",
                                "thumbnail": {"source": "https://upload.wikimedia.org/wikipedia/commons/d/dhaka_bn.jpg"},
                            }
                        }
                    }
                }
            return {
                "query": {
                    "pages": {
                        "20": {
                            "title": "Dhaka",
                            "thumbnail": {"source": "https://upload.wikimedia.org/wikipedia/commons/d/dhaka_en.jpg"},
                        }
                    }
                }
            }

        en_hits = worker.fetch_wikipedia_candidates("Dhaka", lang="en", fetcher=fake_wiki)
        bn_hits = worker.fetch_wikipedia_candidates("ঢাকা", lang="bn", fetcher=fake_wiki)
        self.assertEqual(len(en_hits), 1)
        self.assertEqual(en_hits[0].source, "wikipedia_en")
        self.assertEqual(len(bn_hits), 1)
        self.assertEqual(bn_hits[0].source, "wikipedia_bn")

        self.assertFalse(worker.is_safe_media_url("http://upload.wikimedia.org/a.jpg"))
        self.assertFalse(worker.is_safe_media_url("https://127.0.0.1/secret"))
        self.assertFalse(worker.is_safe_media_url("https://169.254.169.254/latest/meta-data/"))
        self.assertTrue(worker.is_safe_media_url("https://en.wikipedia.org/w/api.php"))

    def test_rejects_junk_document_and_book_scans(self):
        self.assertTrue(worker.is_junk_media_candidate("Narcotics and U.S. Policy.pdf", "https://upload.wikimedia.org/a.jpg"))
        self.assertTrue(worker.is_junk_media_candidate("Soton-Watson, R. W. book cover", "https://upload.wikimedia.org/b.jpg"))
        self.assertTrue(worker.is_junk_media_candidate("Flag_of_Bangladesh.svg", "https://upload.wikimedia.org/c.svg"))
        self.assertFalse(worker.is_junk_media_candidate("Dhaka_Metro_Rail_Station.jpg", "https://upload.wikimedia.org/d.jpg"))

        def fake_junk_fetcher(_url, headers=None):
            return {
                "query": {
                    "pages": {
                        "1": {
                            "title": "File:Narcotics and U.S. Policy.pdf",
                            "imageinfo": [
                                {
                                    "mime": "image/jpeg",
                                    "url": "https://upload.wikimedia.org/wikipedia/commons/n/narcotics.jpg",
                                    "extmetadata": {"LicenseShortName": {"value": "Public Domain"}, "Artist": {"value": "US Gov"}},
                                }
                            ],
                        },
                        "2": {
                            "title": "File:Dhaka_Bridge_Sunset.jpg",
                            "imageinfo": [
                                {
                                    "mime": "image/jpeg",
                                    "url": "https://upload.wikimedia.org/wikipedia/commons/d/bridge.jpg",
                                    "extmetadata": {"LicenseShortName": {"value": "CC BY 4.0"}, "Artist": {"value": "Photo Desk"}},
                                }
                            ],
                        },
                    }
                }
            }

        hits = worker.fetch_wikimedia_candidates("dhaka", fetcher=fake_junk_fetcher)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0].title, "Dhaka_Bridge_Sunset.jpg")


class ScheduleAndAudioFilterTests(unittest.TestCase):
    def test_dhaka_peak_windows_and_daily_cap(self):
        self.assertEqual(
            worker.DHAKA_PEAK_SLOTS_BDT,
            ("08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "19:30", "20:30", "21:30", "22:30"),
        )
        self.assertEqual(len(worker.DHAKA_PEAK_SLOTS_BDT), 10)
        # 08:30 BDT == 02:30 UTC (peak)
        self.assertTrue(worker.is_dhaka_peak_window(dt.datetime(2026, 12, 24, 2, 30, tzinfo=dt.timezone.utc)))
        # 03:30 BDT == 21:30 UTC (off-peak night)
        self.assertFalse(worker.is_dhaka_peak_window(dt.datetime(2026, 12, 24, 21, 30, tzinfo=dt.timezone.utc)))
        # 22:30 BDT == 16:30 UTC (peak)
        self.assertTrue(worker.is_dhaka_peak_window(dt.datetime(2026, 12, 24, 16, 30, tzinfo=dt.timezone.utc)))
        self.assertTrue(worker.can_render_more_today(9, max_per_day=10))
        self.assertFalse(worker.can_render_more_today(10, max_per_day=10))

    def test_audio_chain_and_domain_clean(self):
        solo = worker.build_audio_filter_chain(has_music_bed=False)
        self.assertIn("atempo=1.04", solo)
        self.assertIn("loudnorm=I=-14", solo)
        mixed = worker.build_audio_filter_chain(has_music_bed=True)
        self.assertIn("amix=inputs=2", mixed)
        self.assertNotIn("localhost", worker.resolve_site_domain())
        self.assertEqual(worker.resolve_video_resolution("720p"), (1280, 720))
        self.assertEqual(worker.resolve_video_resolution("1080p"), (1920, 1080))


class RealFfmpegSmokeTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg/ffprobe required")
    def test_render_mp4_smoke(self):
        ffmpeg = shutil.which("ffmpeg")
        ffprobe = shutil.which("ffprobe")
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            img = tmp / "frame.png"
            wav = tmp / "voice.wav"
            out = tmp / "out.mp4"
            thumb = tmp / "out_thumb.jpg"

            subprocess.run(
                [ffmpeg, "-y", "-f", "lavfi", "-i", "color=c=#0A0F1A:s=1280x720:d=1", "-frames:v", "1", str(img)],
                check=True,
                capture_output=True,
            )
            subprocess.run(
                [ffmpeg, "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2.5", str(wav)],
                check=True,
                capture_output=True,
            )

            worker.render_mp4(ffmpeg, img, wav, out, timeout_sec=60, ass_path=None, illustrative=False)
            self.assertTrue(out.is_file())
            self.assertGreater(out.stat().st_size, 1024)
            dur = worker.probe_duration_sec(ffprobe, out)
            self.assertGreater(dur, 1.5)
            worker.export_story_thumbnail(ffmpeg, out, thumb, width=1280, height=720)
            self.assertTrue(thumb.is_file())
            self.assertGreater(thumb.stat().st_size, 512)


if __name__ == "__main__":
    unittest.main()
