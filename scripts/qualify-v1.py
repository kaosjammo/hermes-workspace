"""Run Workspace's regression suites against a released, isolated Hermes v1 host.

Provision the host and Workspace dependencies through Hermes PM first. This
runner never installs packages or reads a live profile. Each invocation retains
its own synthetic homes, test outputs, logs and final machine-readable result.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', type=Path, required=True)
    parser.add_argument('--python', type=Path, required=True)
    parser.add_argument('--node', type=Path, required=True)
    parser.add_argument('--install-state', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    host, output = args.host.resolve(), args.output.resolve()
    if not output.is_relative_to(ROOT / '.local') or output.exists():
        parser.error('Choose a fresh output directory under this checkout\'s .local/')
    version = json.loads((host / 'package.json').read_text())['version']
    if version != '1.0.0':
        parser.error('This qualification targets the released Hermes v1.0.0')
    head = subprocess.check_output(['git', '-C', str(host), 'rev-parse', 'HEAD'], text=True).strip()
    tag = subprocess.check_output(['git', '-C', str(host), 'rev-parse', 'v1.0.0^{commit}'], text=True).strip()
    if head != tag:
        parser.error('The host must be checked out at its v1.0.0 release tag')
    for name in ['home', 'home/.hermes', 'runtime', 'tmp', 'cache', 'smoke/exports', 'issue9/fixtures']:
        (output / name).mkdir(parents=True)
    env = {
        'PATH': os.pathsep.join([str(args.node.absolute().parent), str(args.python.absolute().parent), '/usr/bin', '/bin']),
        'LANG': 'C.UTF-8',
        'HOME': str(output / 'home'),
        'HERMES_HOME': str(output / 'home/.hermes'),
        'HERMES_RUNTIME_DIR': str(output / 'runtime'),
        'XDG_RUNTIME_DIR': str(output / 'runtime'),
        'XDG_CONFIG_HOME': str(output / 'home/.config'),
        'XDG_DATA_HOME': str(output / 'home/.local/share'),
        'XDG_CACHE_HOME': str(output / 'cache'),
        'TMPDIR': str(output / 'tmp'),
        'PYTHONDONTWRITEBYTECODE': '1',
        'PYTHONPATH': os.pathsep.join(map(str, [ROOT, ROOT / 'tests', host])),
        'HWS_PYTHON': str(args.python.absolute()),
        'HWS_QUALIFICATION_HOME': str(output),
        'HWS_SMOKE_OUTPUT': str(output / 'smoke'),
        'ISSUE9_EVIDENCE': str(output / 'issue9'),
        'HWS_NATIVE_DESKTOP_SOURCE': str(host / '.build/webapp-workspace/apps/desktop/src'),
    }
    if args.install_state:
        env['HERMES_INSTALL_STATE_DIR'] = str(args.install_state.resolve())
    identity = subprocess.run([str(args.python), '-c',
        'import json,sys,pypdf,reportlab,persistence_assembly; '
        'print(json.dumps({"python":sys.version,"executable":sys.executable,'
        '"pypdf":pypdf.__version__,"reportlab":reportlab.Version,'
        '"storage_source":persistence_assembly.__file__}))'],
        cwd=ROOT, env=env, text=True, capture_output=True, timeout=30)
    (output / 'runtime-identity.log').write_text(identity.stdout + identity.stderr)
    if identity.returncode:
        raise SystemExit('Prepare the combined Hermes/Workspace PM runtime first; see runtime-identity.log')
    report = {'host_version': version, 'host_commit': head,
        'workspace_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        'bundle_sha256': hashlib.sha256((ROOT / 'desktop/plugin.js').read_bytes()).hexdigest(),
        'runtime': json.loads(identity.stdout), 'checks': [],
        'scope': 'Regression suites and real native host contracts with synthetic profiles/provider responses; separate from rendered shell, external-provider and installed acceptance.'}
    commands = [
        ('backend', [str(args.python), '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py']),
        ('ui', [str(args.node), 'scripts/test-ui.mjs']),
    ]
    for name, command in commands:
        with (output / f'{name}.log').open('w') as stream:
            result = subprocess.run(command, cwd=ROOT, env=env, stdout=stream,
                stderr=subprocess.STDOUT, timeout=600)
        report['checks'].append({'name': name, 'command': command, 'exit': result.returncode})
        (output / 'RESULT.json').write_text(json.dumps(report, indent=2) + '\n')
        print(f'{name}: exit {result.returncode}; {output / (name + ".log")}', flush=True)
    raise SystemExit(int(any(check['exit'] != 0 for check in report['checks'])))


if __name__ == '__main__':
    main()
