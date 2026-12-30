import subprocess
import tempfile
import unittest
from pathlib import Path


class Install(unittest.TestCase):
    def test_installed_commands_outside_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            (home / "systemctl").symlink_to("/usr/bin/true")
            env = {"HOME": directory, "PATH": f"{home}:/usr/bin:/bin"}
            subprocess.run(["./install.sh"], env=env, check=True)

            app = home / ".local/share/orbit/app"
            self.assertTrue((app / "lia/chat.md").is_file())
            cache = home / ".t3/userdata"
            cache.mkdir(parents=True)
            (cache / "usage-scan-cache-v23.json").write_text('{"models":[],"files":{}}')
            (cache / "usage-model-rates.json").write_text('{"document":{}}')
            subprocess.run(
                [
                    "python3",
                    "-c",
                    (
                        "import orbit, os; orbit.storage.init(); os.chdir(os.environ['HOME']); "
                        "assert orbit.sync.usage() == {'rows': [], 'unpriced': []}"
                    ),
                ],
                cwd=app,
                env=env,
                check=True,
            )
            result = subprocess.check_output(
                [home / ".local/bin/lia-submit", "--summary", "Installed"],
                cwd=home,
                env=env,
                text=True,
            )
            self.assertEqual(result, "Saved 1\n")
