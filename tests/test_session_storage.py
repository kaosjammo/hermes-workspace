"""Native profile readers: public v1 storage and deliberate 0.23 compatibility."""
import builtins
from contextlib import contextmanager
import importlib.util
from pathlib import Path
import sys
import tempfile
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from workspace_plugin.session_storage import PublicSessions


class SessionStorageContracts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name) / 'profiles' / 'alpha'
        self.other = Path(self.tmp.name) / 'profiles' / 'beta'
        self.home.mkdir(parents=True)
        self.calls = []
        self.closed = []
        self.handle = SimpleNamespace(
            scope=SimpleNamespace(profile_dir=self.home), read_only=True,
            sessions=SimpleNamespace(get=Mock(return_value=object())),
            lineage=SimpleNamespace(lineage=Mock(return_value=('root', 'child'))))
        api = ModuleType('persistence_assembly')
        api.profile_scope = Mock(side_effect=lambda *, home: SimpleNamespace(profile_dir=home))
        api.store_exists = Mock(return_value=True)

        @contextmanager
        def open_reader(target):
            self.calls.append(target)
            try:
                yield self.handle
            finally:
                self.closed.append(target)

        api.open_persistence_reader = Mock(side_effect=open_reader)
        self.api = api
        self.legacy = ModuleType('hermes_state')
        self.legacy.SessionDB = Mock(side_effect=AssertionError('v1 must not fall back to SessionDB'))
        self.modules = patch.dict(sys.modules, persistence_assembly=api, hermes_state=self.legacy)
        self.modules.start()
        self.addCleanup(self.modules.stop)

    def test_v1_reads_captured_home_and_releases_the_owned_read_only_handle(self):
        reader = PublicSessions(self.home)
        self.assertEqual(reader.require_session('child'), 'root')
        self.api.profile_scope.assert_called_once_with(home=self.home.resolve())
        self.assertEqual(self.calls, [self.home.resolve()])
        self.assertEqual(self.closed, self.calls)
        self.handle.sessions.get.assert_called_once_with('child')
        self.handle.lineage.lineage.assert_called_once_with('child')
        self.legacy.SessionDB.assert_not_called()

    def test_fork_or_tool_session_remains_its_own_conversation(self):
        self.handle.lineage.lineage.return_value = ('fork',)
        self.assertEqual(PublicSessions(self.home).require_session('fork'), 'fork')

    def test_unknown_session_is_refused_without_a_lineage_read(self):
        self.handle.sessions.get.return_value = None
        with self.assertRaisesRegex(ValueError, 'unavailable in this profile'):
            PublicSessions(self.home).require_session('foreign')
        self.handle.lineage.lineage.assert_not_called()
        self.assertEqual(self.closed, self.calls)

    def test_missing_store_does_not_open_create_or_migrate_anything(self):
        before = list(self.home.rglob('*'))
        self.api.store_exists.return_value = False
        with self.assertRaisesRegex(ValueError, 'Create or select'):
            PublicSessions(self.home).require_session('child')
        self.api.open_persistence_reader.assert_not_called()
        self.assertEqual(list(self.home.rglob('*')), before)
        self.legacy.SessionDB.assert_not_called()

    def test_foreign_profile_from_scope_or_reader_is_rejected_before_repository_access(self):
        self.api.profile_scope.return_value = SimpleNamespace(profile_dir=self.other)
        self.api.profile_scope.side_effect = None
        with self.assertRaisesRegex(ValueError, 'does not belong'):
            PublicSessions(self.home).require_session('child')
        self.api.open_persistence_reader.assert_not_called()
        self.api.profile_scope.return_value = SimpleNamespace(profile_dir=self.home)
        self.handle.scope.profile_dir = self.other
        with self.assertRaisesRegex(ValueError, 'does not belong'):
            PublicSessions(self.home).require_session('child')
        self.handle.sessions.get.assert_not_called()
        self.assertEqual(self.closed, self.calls)

    def test_injected_v1_handle_requires_explicit_matching_profile_and_read_only_mode(self):
        self.assertEqual(PublicSessions(self.home, db=self.handle).require_session('child'), 'root')
        self.handle.read_only = False
        with self.assertRaisesRegex(ValueError, 'read-only'):
            PublicSessions(self.home, db=self.handle).require_session('child')
        self.handle.read_only = True
        self.handle.scope.profile_dir = self.other
        with self.assertRaisesRegex(ValueError, 'does not belong'):
            PublicSessions(self.home, db=self.handle).require_session('child')
        self.api.open_persistence_reader.assert_not_called()

    def test_unknown_injected_handle_is_not_trusted_from_the_callers_profile_label(self):
        db = SimpleNamespace(get_session=lambda _: {'id': 'child'})
        with self.assertRaisesRegex(ValueError, 'does not belong'):
            PublicSessions(self.home, db=db).require_session('child')

    def test_v1_provider_open_or_repository_errors_never_trigger_a_legacy_fallback(self):
        self.api.open_persistence_reader.side_effect = RuntimeError('provider unavailable')
        with self.assertRaisesRegex(RuntimeError, 'provider unavailable'):
            PublicSessions(self.home).require_session('child')
        self.legacy.SessionDB.assert_not_called()

    def test_failed_repository_read_releases_the_owned_handle_without_fallback(self):
        self.handle.sessions.get.side_effect = RuntimeError('read failed')
        with self.assertRaisesRegex(RuntimeError, 'read failed'):
            PublicSessions(self.home).require_session('child')
        self.assertEqual(self.closed, self.calls)
        self.legacy.SessionDB.assert_not_called()

    def test_broken_v1_dependency_is_not_misread_as_an_older_host(self):
        original = builtins.__import__

        def broken(name, *args, **kwargs):
            if name == 'persistence_assembly':
                raise ModuleNotFoundError('missing provider dependency', name='provider_dependency')
            return original(name, *args, **kwargs)

        with patch('builtins.__import__', side_effect=broken):
            with self.assertRaisesRegex(ModuleNotFoundError, 'missing provider dependency'):
                PublicSessions(self.home).require_session('child')
        self.legacy.SessionDB.assert_not_called()

    def test_missing_or_invalid_lineage_never_grants_the_supplied_id(self):
        for lineage in [(), [], ('another',), ('', 'child'), 'child', None]:
            with self.subTest(lineage=lineage):
                self.handle.lineage.lineage.return_value = lineage
                with self.assertRaisesRegex(ValueError, 'lineage is unavailable'):
                    PublicSessions(self.home).require_session('child')

    def test_invalid_session_ids_do_not_touch_host_storage(self):
        for value in [None, '', 7, [], {}]:
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'exact native'):
                PublicSessions(self.home).require_session(value)
        self.api.profile_scope.assert_not_called()

    def test_legacy_host_is_used_only_when_the_modern_module_is_absent(self):
        (self.home / 'state.db').touch()
        db = SimpleNamespace(get_session=Mock(return_value={'id': 'child'}),
            get_compression_lineage=Mock(return_value=['root', 'child']), close=Mock())
        self.legacy.SessionDB = Mock(return_value=db)
        with patch.dict(sys.modules, persistence_assembly=None):
            self.assertEqual(PublicSessions(self.home).require_session('child'), 'root')
        self.legacy.SessionDB.assert_called_once_with(self.home / 'state.db', read_only=True)
        db.close.assert_called_once()

    def test_legacy_missing_store_is_not_created(self):
        with patch.dict(sys.modules, persistence_assembly=None):
            with self.assertRaisesRegex(ValueError, 'Create or select'):
                PublicSessions(self.home).require_session('child')
        self.assertFalse((self.home / 'state.db').exists())
        self.legacy.SessionDB.assert_not_called()

    def test_legacy_injected_handle_must_name_the_captured_profile(self):
        db = SimpleNamespace(db_path=self.other / 'state.db', get_session=Mock(),
            get_compression_lineage=Mock())
        with self.assertRaisesRegex(ValueError, 'does not belong'):
            PublicSessions(self.home, db=db).require_session('child')
        db.get_session.assert_not_called()
        db.db_path = self.home / 'state.db'
        db.get_session.return_value = {'id': 'child'}
        db.get_compression_lineage.return_value = ['child']
        self.assertEqual(PublicSessions(self.home, db=db).require_session('child'), 'child')


@unittest.skipUnless(importlib.util.find_spec('persistence_assembly') is not None,
    'Released Hermes v1 source is required for real storage integration checks')
class ReleasedV1SessionStorage(unittest.TestCase):
    def setUp(self):
        from persistence_assembly import open_persistence, profile_scope
        from persistence.conversation.sessions import NewSession
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name) / 'profiles' / 'alpha'
        self.other = Path(self.tmp.name) / 'profiles' / 'beta'
        self.home.mkdir(parents=True)
        self.scope = profile_scope(home=self.home)
        self.writer = open_persistence(self.scope, eager=True)
        self.addCleanup(self.writer.close)
        self.writer.sessions.create(NewSession(session_id='plain', source='cli'))

    def test_real_v1_reader_reads_existing_store_and_refuses_a_foreign_profile(self):
        self.assertEqual(PublicSessions(self.home).require_session('plain'), 'plain')
        with self.assertRaisesRegex(ValueError, 'Create or select'):
            PublicSessions(self.other).require_session('plain')
        self.assertFalse(self.other.exists())

    def test_real_v1_reader_preserves_compaction_and_fork_identity(self):
        from persistence.conversation.sessions import NewSession, SessionLineageKind
        self.writer.sessions.end('plain', 'compression')
        self.writer.sessions.create(NewSession(session_id='compressed', source='cli', parent_session_id='plain'))
        self.writer.sessions.create(NewSession(session_id='fork', source='cli', parent_session_id='plain',
            lineage_kind=SessionLineageKind.BRANCH))
        self.writer.sessions.create(NewSession(session_id='tool', source='tool', parent_session_id='plain'))
        reader = PublicSessions(self.home)
        self.assertEqual(reader.require_session('compressed'), 'plain')
        self.assertEqual(reader.require_session('fork'), 'fork')
        self.assertEqual(reader.require_session('tool'), 'tool')

    def test_real_v1_read_does_not_change_native_database_bytes(self):
        from persistence_assembly import store_location
        self.writer.close()
        path = store_location(self.scope)
        before = path.read_bytes()
        wal = path.with_name(path.name + '-wal')
        before_wal = wal.read_bytes() if wal.exists() else b''
        self.assertEqual(PublicSessions(self.home).require_session('plain'), 'plain')
        with self.assertRaisesRegex(ValueError, 'unavailable in this profile'):
            PublicSessions(self.home).require_session('missing')
        self.assertEqual(path.read_bytes(), before)
        # SQLite may create empty WAL/SHM coordination files for a WAL reader;
        # they are not a store creation, data write, migration or repair.
        self.assertEqual(wal.read_bytes() if wal.exists() else b'', before_wal)


if __name__ == '__main__':
    unittest.main()
