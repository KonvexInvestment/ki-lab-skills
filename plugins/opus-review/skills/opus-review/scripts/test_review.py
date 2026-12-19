"""Lokale Regressionstests. Kein Netz, kein tatsächlicher Claude-Aufruf."""
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import stat
import subprocess as sp
import sys
import tempfile
import unittest
from unittest import mock

import review as r
from review import invoke as review_process


def response(files, problems=(), checks=()):
    return dict(reviewed_files=list(files), findings=list(problems), recheck=list(checks),
                limitations=["Nur bereitgestellter Ausschnitt."], summary="Prüfung abgeschlossen.",
                verdict="needs-attention" if problems else "approve")


def envelope(review, model=r.MODEL):
    return dict(type="result", subtype="success", is_error=False, terminal_reason="completed",
                modelUsage={model: {"canonicalModel":model,"provider":"firstParty"}}, structured_output=review)


BUG = dict(file="a.py", severity="P1", title="Nullwert verloren", evidence="Verzweigung überspringt null.",
           line_start=2, line_end=2, recommendation="Explizit auf None prüfen.", test="Prüfe 0.")
CHECK = dict(id="F1", status="resolved", evidence="Nullwert bleibt erhalten.")


class TestProject(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name).resolve()
        self.repo = self.tmp/"Multiprojekt ü"
        self.repo.mkdir()
        self.patch = mock.patch.object(tempfile, "tempdir", str(self.tmp))
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.git("init", "--quiet", "-b", "main")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        self.git("config", "core.hooksPath", str(self.tmp/"empty-hooks"))
        self.git("config", "core.autocrlf", "input")
        self.f = self.repo/"a.py"
        self.b = self.repo/"b klein.txt"
        self.f.write_text("def price(value):\n    return value\n")
        self.b.write_text("hinweis\n")
        (self.repo/".gitignore").write_text("ignoriert.txt\n")
        self.git("add", ".")
        self.git("commit", "-qm", "Start")
        self.git("switch","-qc","feature")
        self.f.write_text("def price(value):\n    return value or 5\n")
        # Jeder nicht ausdrücklich simulierte Versand würde den Test fehlschlagen lassen.
        patch = mock.patch.object(r, "invoke", side_effect=AssertionError("Ungeplanter Provideraufruf"))
        self.simulation = patch.start()
        self.addCleanup(patch.stop)

    def git(self, *args):
        return sp.check_output(["git", "-C", str(self.repo), *args], stderr=sp.PIPE)

    def run_cli(self, *args):
        capture = io.StringIO()
        with redirect_stdout(capture), mock.patch.object(sys, "argv", ["review.py","--cwd",str(self.repo),*args]):
            r.main()
        return json.loads(capture.getvalue())

    def send(self, data, *args):
        plan = self.run_cli(*args)
        self.simulation.side_effect = None
        self.simulation.return_value = envelope(data,plan["model"])
        return self.run_cli(*args, "--send", plan["sha256"])

    def test_opus_default_fable_opt_in(self):
        plan = self.run_cli()
        self.assertEqual((plan["model"],plan["requested_effort"]),("claude-opus-5-5","xhigh"))
        self.assertEqual(plan, self.run_cli("--model","opus"))
        other = self.run_cli("--model","fable")
        self.assertEqual((other["model"],other["requested_effort"]),("claude-fable-5-2","high"))
        self.assertEqual(other, self.run_cli("--model","claude-fable-5-2"))
        self.assertNotEqual(other["sha256"], plan["sha256"])
        with self.assertRaisesRegex(r.ReviewError,"Prüfauftrag geändert"):
            self.run_cli("--model","fable","--send",plan["sha256"])
        self.simulation.assert_not_called()

    def test_fable_second_round_keeps_model_and_effort(self):
        first = self.send(response(["a.py"],[BUG]), "--model","fable")
        self.assertEqual(self.simulation.call_args.args[1], "claude-fable-5-2")
        self.f.write_text("def price(value):\n    return 5 if value is None else value\n")
        args=["--previous",first["report"]]
        with self.assertRaisesRegex(r.ReviewError,"Modells"):
            self.run_cli(*args,"--model","opus")
        second = self.send(response(["a.py"],checks=[CHECK]), *args)
        self.assertEqual(self.simulation.call_args.args[1], r.FABLE)
        self.assertEqual((second["model"],second["requested_effort"]),("claude-fable-5-2","high"))
        data = json.loads(Path(first["report"]).read_bytes())
        data["requested_effort"]="xhigh"
        Path(first["report"]).write_text(json.dumps(data))
        with self.assertRaisesRegex(r.ReviewError,"Denkstufe"):
            self.run_cli(*args)

    def test_wrong_effort_and_implicit_fallback(self):
        for model in [r.MODEL, r.FABLE]:
            reply = envelope(response(["a.py"]), model)
            bad = "high" if model==r.MODEL else "xhigh"
            for altered in [dict(reply,effortLevel=bad), dict(reply,modelUsage={model:{"effort":bad}})]:
                with self.assertRaisesRegex(r.ReviewError,"Denkstufe"):
                    r.extract(altered,model,{"a.py":2},[])
            with self.assertRaisesRegex(r.ReviewError,"Modell"):
                r.extract(reply, r.FABLE if model == r.MODEL else r.MODEL,{"a.py":2},[])

    def test_provider_arguments(self):
        # Auch auf Windows die echten Argumente prüfen, ohne Programme zu starten.
        with mock.patch.object(r.shutil,"which",return_value=str(self.tmp/"claude.exe")), \
                mock.patch.object(r.sp,"Popen") as process:
            process.return_value.communicate.return_value=(b"{}",b"")
            process.return_value.returncode=0
            for model,effort in ((r.MODEL,"xhigh"),(r.FABLE,"high")):
                review_process('{"probe":true}',model,3,self.repo)
                argv=process.call_args.args[0]
                self.assertEqual(argv[argv.index("--model")+1],model)
                self.assertEqual(argv[argv.index("--effort")+1],effort)
                self.assertEqual(argv.count("--effort"),1)
                self.assertEqual(argv[argv.index("--tools")+1],"")
                self.assertNotIn("--fallback-model",argv)
                self.assertNotIn("--effort",process.call_args.kwargs["env"])
                self.assertNotIn("CLAUDE_CODE_EFFORT_LEVEL",process.call_args.kwargs["env"])

    def test_select_context_and_untracked(self):
        self.b.write_text("vertrauliche andere Änderung", encoding="utf-8")
        (self.repo/"neu ü.py").write_text("Zeile eins\n")
        (self.repo/"ignoriert.txt").write_text("ausgeschlossen")
        plan = self.run_cli()
        self.assertEqual(plan["files"], ["a.py","b klein.txt"])
        self.assertEqual(plan["ignored_untracked"], 1)
        plan = self.run_cli("--paths","neu ü.py","--context","a.py","--show")
        self.assertIn("Zeile eins", plan["request"]["patches"][0]["diff"])
        self.assertIn("or 5", plan["request"]["context"]["a.py"])
        self.assertNotIn("vertrauliche", r.encode(plan))
        with self.assertRaises(r.ReviewError):
            self.run_cli("--paths","ignoriert.txt")

    def test_scopes_and_frozen_base(self):
        self.git("add","a.py")
        self.f.write_text("nur Arbeit\n")
        self.assertNotIn("nur Arbeit",str(self.run_cli("--scope","staged","--show")))
        self.assertIn("nur Arbeit",str(self.run_cli("--show")))
        self.git("commit","-qm","Anpassung")
        first = self.send(response(["a.py"],[BUG]), "--base","main")
        self.assertIn("or 5", str(self.run_cli("--base","main","--show")))
        self.assertNotIn("nur Arbeit",str(self.run_cli("--base","main","--show")))
        self.assertIn("nur Arbeit",str(self.run_cli("--base","main","--scope","all","--show")))
        self.b.write_text("andere Arbeit\n")
        # Beim ersten Lauf liegt bereits fremde Arbeit in a.py.
        with self.assertRaisesRegex(r.ReviewError, "Unveränderter"):
            self.run_cli("--previous",first["report"])
        with self.assertRaisesRegex(r.ReviewError, "vermischte"):
            self.run_cli("--previous",first["report"],"--with-fixes")
        self.git("add","a.py")
        self.git("commit","-qm","Korrektur")
        again = self.run_cli("--previous",first["report"],"--show")
        self.assertIn("nur Arbeit",str(again))
        self.assertNotIn("andere Arbeit",str(again))
        self.assertEqual(again["scope"],"branch")

    def test_branch_context_fixed_and_local_fixes_opt_in(self):
        self.git("commit","-qam","Branch")
        self.b.write_text("unbeteiligter Kontext\n")
        first = self.send(response(["a.py"],[BUG]),"--base","main","--context","b klein.txt")
        args = ["--previous",first["report"]]
        with self.assertRaisesRegex(r.ReviewError, "Unveränderter"):
            self.run_cli(*args,"--with-fixes")
        self.f.write_text("def price(value):\n    return 5 if value is None else value\n")
        with self.assertRaisesRegex(r.ReviewError, "Unveränderter"):
            self.run_cli(*args)
        again = self.run_cli(*args,"--with-fixes","--show")
        self.assertEqual(again["scope"],"all")
        self.assertIn("is None",str(again))
        self.assertNotIn("unbeteiligter",str(again))
        self.assertEqual(again["request"]["context"]["b klein.txt"].splitlines(),["hinweis"])

    def test_index_fix_without_adding(self):
        self.git("add","a.py")
        first = self.send(response(["a.py"],[BUG]),"--scope","staged")
        index = self.git("show",":a.py")
        self.f.write_text("def price(value):\n    return 5 if value is None else value\n")
        with self.assertRaisesRegex(r.ReviewError,"Unveränderter"):
            self.run_cli("--previous",first["report"])
        p = self.run_cli("--previous",first["report"],"--with-fixes","--show")
        self.assertIn("is None",str(p))
        self.assertEqual(self.git("show",":a.py"), index)

    def test_index_mixed_does_not_expose(self):
        self.git("add","a.py")
        self.f.write_text("interne andere Anpassung\n")
        first = self.send(response(["a.py"],[BUG]),"--scope","staged")
        p = self.run_cli("--scope","staged","--show")
        self.assertEqual(p["local_overlap"],["a.py"])
        self.assertNotIn("interne andere",str(p))
        with self.assertRaisesRegex(r.ReviewError,"vermischte"):
            self.run_cli("--previous",first["report"],"--with-fixes")

    def test_partial_and_full_revert(self):
        self.b.write_text("Geändert", encoding="utf-8")
        first = self.send(response(["a.py","b klein.txt"],[BUG]))
        self.f.write_text("def price(value):\n    return value\n")
        partial = self.run_cli("--previous",first["report"],"--show")
        self.assertEqual(partial["request"]["patches"][0],{"file":"a.py","status":"restored","diff":""})
        self.assertEqual(partial["request"]["patches"][1]["status"],"M")
        self.b.write_text("hinweis\n")
        all_back = self.run_cli("--previous",first["report"],"--show")
        self.assertEqual({row["status"] for row in all_back["request"]["patches"]},{"restored"})

    def test_context_alone_cannot_trigger_recheck(self):
        first = self.send(response(["a.py"],[BUG]),"--paths","a.py","--context","b klein.txt")
        self.b.write_text("geänderter Kontext", encoding="utf-8")
        with self.assertRaisesRegex(r.ReviewError,"Lesekontext"):
            self.run_cli("--previous",first["report"])

    def test_two_rounds_and_limits(self):
        status = self.git("status","--short")
        first = self.send(response(["a.py"],[BUG]),"--focus","Bedingung")
        self.assertEqual(self.git("status","--short"),status)
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(os.stat(first["report"]).st_mode),0o600)
        with self.assertRaisesRegex(r.ReviewError,"Unveränderter"):
            self.run_cli("--previous",first["report"],"--reply","Nur Text geändert")
        self.f.write_text("def price(value):\n    return 5 if value is None else value\n")
        args = ["--previous",first["report"],"--reply","F1 erledigt"]
        review = self.run_cli(*args,"--show")["request"]
        self.assertEqual(review["previous"][0]["id"],"F1")
        self.assertEqual(review["focus"],"Bedingung")
        second = self.send(response(["a.py"],checks=[CHECK]), *args)
        self.assertEqual(second["round"],2)
        with self.assertRaisesRegex(r.ReviewError, "Runde 1"):
            self.run_cli("--previous",second["report"])

    def test_outdated_response_marked(self):
        plan = self.run_cli()
        def update(*_args):
            self.f.write_text("changed again\n")
            return envelope(response(["a.py"]))
        self.simulation.side_effect=update
        data=self.run_cli("--send",plan["sha256"])
        self.assertFalse(data["current"])
        self.assertEqual(data["review"]["verdict"],"approve")
        self.assertFalse(json.loads(Path(data["report"]).read_text())["current"])

    def test_digest_binds_content_and_order(self):
        first = self.run_cli()
        with self.assertRaises(r.ReviewError):
            self.run_cli("--send",first["sha256"],"--focus","anderer Auftrag")
        self.f.write_text("zweite Version")
        with self.assertRaises(r.ReviewError):
            self.run_cli("--send",first["sha256"])
        self.simulation.assert_not_called()

    def test_path_controls(self):
        for name in ("/tmp","../anders",".env","keys.pem",".git/config","areas/coaching.md","wp-config.php",
                     ".ssh/config","bank/auszug.csv","unterordner/../a.py","--help","./a.py","foo\nbar"):
            with self.subTest(path=name), self.assertRaises(r.ReviewError):
                r.safe_path(name)
        if os.name == "nt":
            return  # Die Erlaubnis für symbolische Links ist je Windows-Installation verschieden.
        (self.repo/"fremd").symlink_to(self.tmp)
        with self.assertRaises(r.ReviewError):
            self.run_cli("--context","fremd/privat")
        (self.repo/"verweis").symlink_to(self.f)
        with self.assertRaises(r.ReviewError):
            self.run_cli("--paths","verweis")
        (self.repo/"bild").write_bytes(b"abc\0xyz")
        with self.assertRaises(r.ReviewError):
            self.run_cli("--paths","bild")

    def test_secret_in_added_removed_lines_and_focus(self):
        self.f.write_text('client_secret = "fake-placeholder-value"')
        with self.assertRaisesRegex(r.ReviewError,"Zugangsmaterial"):
            self.run_cli("--show")
        self.git("add","a.py")
        self.git("commit","-qm","Beispiel")
        self.f.write_text("# leer")
        with self.assertRaisesRegex(r.ReviewError,"Zugangsmaterial"):
            self.run_cli()
        self.b.write_text("Lesen")
        with self.assertRaisesRegex(r.ReviewError,"Zugangsmaterial"):
            self.run_cli("--paths","b klein.txt","--focus","Bearer geheimer-testwert")

    def test_deleted_and_staged(self):
        self.f.unlink()
        self.assertEqual(self.run_cli("--show")["request"]["patches"][0]["status"],"D")
        self.git("add","a.py")
        self.f.write_text("nicht im Index")
        plan = self.run_cli("--scope","staged","--show")
        self.assertNotIn("nicht im Index",str(plan))
        self.assertEqual(plan["request"]["patches"][0]["status"],"D")

    def test_no_diff_or_oversize(self):
        with self.assertRaisesRegex(r.ReviewError,"Keine Änderungen"):
            self.run_cli("--scope","staged")
        self.f.write_text("x"*(r.MAX_INPUT+4))
        with self.assertRaisesRegex(r.ReviewError,"Paketgröße"):
            self.run_cli()

    def test_actual_model_and_structure(self):
        ok = envelope(response(["a.py"]))
        self.assertEqual(r.extract(ok,r.MODEL,{"a.py":3},[]),ok["structured_output"])
        for invalid in [dict(is_error=True), dict(terminal_reason="interrupted"), dict(modelUsage={}),
                        dict(modelUsage={"other":{}}),dict(modelUsage={r.MODEL:{"canonicalModel":"other"}}),
                        dict(structured_output={}), dict(permission_denials=[{"tool":"Read"}])]:
            with self.subTest(invalid=invalid),self.assertRaises(r.ReviewError):
                r.extract(dict(ok,**invalid),r.MODEL,{"a.py":3},[])

    def test_coverage_severity_lines_and_recheck(self):
        for bad in [response([]), response(["b.py"]), response(["a.py","a.py"]),
                    response(["a.py"],[dict(BUG,file="b.py")]), response(["a.py"],[dict(BUG,severity="X")]),
                    response(["a.py"],[dict(BUG,line_end=3)]), response(["a.py"],[dict(BUG,line_start=True)]),
                    dict(response(["a.py"],[BUG]),verdict="approve")]:
            with self.subTest(bad=bad), self.assertRaises(r.ReviewError):
                r.validate(bad,{"a.py":2},[])
        for checks in [[],[CHECK,CHECK],[dict(CHECK,id="F2")],[dict(CHECK,status="open")],[dict(CHECK,status="unclear")]]:
            with self.subTest(checks=checks), self.assertRaises(r.ReviewError):
                r.validate(response(["a.py"],checks=checks),{"a.py":2},[dict(BUG,id="F1")])


@unittest.skipUnless(os.name == "posix", "Prozesstests mit POSIX-Shebang und Signalen")
class TestClaudeProcess(unittest.TestCase):
    """Prüft die echte Prozessgrenze mit einem lokalen Claude-Doppelgänger."""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.repo = self.root/"repo"
        self.repo.mkdir()
        self.command = self.root/"claude"
        resolution = mock.patch.object(r.shutil, "which", side_effect=lambda name: str(self.command))
        resolution.start()
        self.addCleanup(resolution.stop)

    def simulate(self, snippet, timeout=5):
        self.command.write_text("#!"+sys.executable+"\n"+snippet)
        self.command.chmod(0o700)
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY":"test_dummy","PRIVATE_VALUE":"not_in_prompt"}):
            return r.invoke('{"check":true}',r.MODEL,timeout,self.repo)

    def test_isolated_no_secrets_no_tools(self):
        result = self.simulate("""import sys, os, json
from pathlib import Path
assert list(Path.cwd().iterdir()) == []
assert 'ANTHROPIC_API_KEY' not in os.environ and 'PRIVATE_VALUE' not in os.environ
argv=sys.argv
for k in ['--restricted','--safe-mode','--strict-mcp-config','--disable-slash-commands','--no-session-persistence']:
    assert k in argv
assert '--fallback-model' not in argv
assert argv[argv.index('--tools')+1]==''
assert argv[argv.index('--model')+1]=='claude-opus-5-5'
assert argv[argv.index('--effort')+1]=='xhigh'
assert json.loads(argv[argv.index('--json-schema')+1])['additionalProperties'] is False
assert sys.stdin.read()=='{"check":true}'
print(json.dumps({'cwd':str(Path.cwd())}))
""")
        self.assertFalse(Path(result["cwd"]).exists())

    def test_cli_errors_do_not_echo_raw_output(self):
        with self.assertRaisesRegex(r.ReviewError,"Anmeldung") as ctx:
            self.simulate("import sys\nsys.exit('not logged in. Tag: DO_NOT_PRINT')")
        self.assertNotIn("DO_NOT_PRINT",str(ctx.exception))
        with self.assertRaisesRegex(r.ReviewError,"Nutzungslimit"):
            self.simulate("import sys\nsys.exit('rate limit')")
        with self.assertRaises(ValueError):
            self.simulate("print('keine strukturierte Antwort')")

    def test_timeout(self):
        with self.assertRaisesRegex(r.ReviewError,"Zeitlimit"):
            self.simulate("import signal\nsignal.pause()",timeout=1)

    def test_reject_executable_inside_repo(self):
        self.command = self.repo/"claude"
        with self.assertRaisesRegex(r.ReviewError,"außerhalb"):
            self.simulate("raise AssertionError()")


if __name__ == "__main__":
    unittest.main()
