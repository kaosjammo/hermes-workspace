"""Read native conversation identity through the host's public storage API.

Hermes v1 readers are bound to an explicit captured profile and never create,
migrate or repair its store. The legacy adapter is used only when that API is
absent, never after an installed v1 provider refuses or fails a read.
"""
from contextlib import contextmanager
from pathlib import Path


def _storage_api():
    try:
        import persistence_assembly
    except ModuleNotFoundError as exc:
        if exc.name != 'persistence_assembly':
            raise
        return None
    return persistence_assembly


class PublicSessions:
    def __init__(self, profile_home, *, db=None):
        self.profile_home = Path(profile_home).resolve()
        # An injected handle is an in-process test seam, never an HTTP argument.
        self._db = db

    def _require_profile(self, db, *, modern):
        if modern:
            scope = getattr(db, 'scope', None)
            home = getattr(scope, 'profile_dir', None)
            if home is None or Path(home).resolve() != self.profile_home:
                raise ValueError('Native database does not belong to this Workspace profile')
            if getattr(db, 'read_only', None) is not True:
                raise ValueError('Workspace requires a read-only native storage handle')
        else:
            path = getattr(db, 'db_path', None)
            if path is None or Path(path).resolve() != self.profile_home / 'state.db':
                raise ValueError('Native database does not belong to this Workspace profile')

    @contextmanager
    def database(self):
        """Yield ``(handle, modern)`` without lending repositories past close."""
        if self._db is not None:
            modern = getattr(self._db, 'scope', None) is not None
            self._require_profile(self._db, modern=modern)
            yield self._db, modern
            return
        storage = _storage_api()
        if storage is not None:
            scope = storage.profile_scope(home=self.profile_home)
            if Path(scope.profile_dir).resolve() != self.profile_home:
                raise ValueError('Native database does not belong to this Workspace profile')
            if not storage.store_exists(scope):
                raise ValueError('Create or select a native thread before Address')
            with storage.open_persistence_reader(scope.profile_dir) as db:
                self._require_profile(db, modern=True)
                yield db, True
            return
        # Hermes 0.23 has no persistence interface. Its documented SessionDB
        # reader is deliberately isolated from the v1 compatibility stand-in.
        path = self.profile_home / 'state.db'
        if not path.is_file():
            raise ValueError('Create or select a native thread before Address')
        from hermes_state import SessionDB
        db = SessionDB(path, read_only=True)
        try:
            yield db, False
        finally:
            db.close()

    def require_session(self, session_id):
        if not isinstance(session_id, str) or not session_id:
            raise ValueError('An exact native stored session id is required')
        with self.database() as (db, modern):
            session = db.sessions.get(session_id) if modern else db.get_session(session_id)
            if session is None:
                raise ValueError('Native thread is unavailable in this profile')
            lineage = db.lineage.lineage(session_id) if modern else db.get_compression_lineage(session_id)
            # An empty lineage means the session vanished between the two reads.
            # Never turn that uncertainty into a new grant for the supplied id.
            if not isinstance(lineage, (tuple, list)) or not lineage or session_id not in lineage \
                    or not all(isinstance(value, str) and value for value in lineage):
                raise ValueError('Native thread lineage is unavailable in this profile')
            return lineage[0]
