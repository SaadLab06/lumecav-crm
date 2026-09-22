import { ROLE_COLOR } from '@/domain/constants';

/**
 * `.who`, the role chip. Port of the mockup's `who(r)` helper, line 341.
 *
 * `ROLE_COLOR` is wider than the six roles: the Journal also colours the two non human
 * actors, `Automatique` and `Simulation`, which is why this takes a plain string.
 */
export function Who({ role }: { role: string }) {
  return (
    <span className="who" style={{ background: ROLE_COLOR[role] ?? '#666' }}>
      {role}
    </span>
  );
}
