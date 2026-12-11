import { useMemo } from 'react';
import type { Host } from '@orchestrator/contracts';
import { MEMBER_ROOM_LIMITS, memberSeatId, memberSeatOf } from '@orchestrator/contracts';
import { Badge } from '@orchestrator/ui';
import { useAccess } from '../../lib/access.ts';
import { useOffice } from '../../lib/store.ts';
import { memberRoomHosts } from '../../lib/views.ts';

/** A place a new employee can live: a machine everyone shares, a member's room — the hiring person's own, or (for an owner) another member's. */
export interface HirePlace {
  host: Host;
  /** In my own room. */
  mine: boolean;
  /** In a member's room (mine, or another member's): a seat there, that member's folders and Claude account. */
  room: boolean;
  /** Whose room, when it is another member's (their name); null for mine and for the shared office. */
  whose: string | null;
  /** Why nobody can be started there right now, if so. */
  problem: string | null;
}

/**
 * Where someone can be hired: the office's shared machines, and — for a member whose computer is in the office —
 * their own room. An owner is offered every other member's room too (2026-12-11, the owner: "let me hire new agents
 * in others' rooms"), except a room its member has closed.
 */
export function useHirePlaces(): { places: HirePlace[]; myRoomUnavailable: string | null } {
  const can = useAccess();
  const hosts = useOffice((s) => s.hosts);
  const myHost = useOffice((s) => s.myHost);
  return useMemo(() => {
    const all = Object.values(hosts).filter((h) => h.status !== 'revoked');
    const shared = all.filter((h) => !h.memberId && can.usable(h)).sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
    const own = all.filter((h) => !!can.me?.id && h.memberId === can.me.id).sort((a, b) => Number(b.id === myHost.hostId) - Number(a.id === myHost.hostId) || Number(b.status === 'online') - Number(a.status === 'online'));
    const places: HirePlace[] = [
      ...shared.map((host) => ({ host, mine: false, room: false, whose: null, problem: host.status === 'online' ? null : `${host.name} is offline right now` })),
      // One room, and every machine of mine that someone in it can work on: the computer this window is on (else
      // whichever of mine is connected), and each server I brought in and keep to myself.
      ...own.filter((h) => !h.ownerId).slice(0, 1).map((host) => ({ host, mine: true, room: true, whose: null, problem: host.status === 'online' ? null : 'Your computer is not connected to the office right now' })),
      ...own.filter((h) => !!h.ownerId).sort((a, b) => a.name.localeCompare(b.name)).map((host) => ({ host, mine: true, room: true, whose: null, problem: host.status === 'online' ? null : `${host.name} is not connected to the office right now` })),
    ];
    // An owner: every other member's room that is open — their computer (the connected one first), and each server
    // they keep to themselves.
    if (can.owner) {
      const others = new Map<string, Host[]>();
      for (const h of all) if (h.memberId && h.memberId !== can.me?.id && !h.room?.locked) others.set(h.memberId, [...(others.get(h.memberId) ?? []), h]);
      for (const hs of [...others.values()].sort((a, b) => (a[0]!.memberName ?? '').localeCompare(b[0]!.memberName ?? ''))) {
        const whose = hs[0]!.memberName ?? 'a member';
        const computer = hs.filter((h) => !h.ownerId).sort((a, b) => Number(b.status === 'online') - Number(a.status === 'online'))[0];
        for (const host of [...(computer ? [computer] : []), ...hs.filter((h) => !!h.ownerId).sort((a, b) => a.name.localeCompare(b.name))]) {
          places.push({ host, mine: false, room: true, whose, problem: host.status === 'online' ? null : `${host.ownerId ? host.name : `${whose}'s computer`} is not connected to the office right now` });
        }
      }
    }
    // Why there is no "my room" to offer, when there could be one.
    const myRoomUnavailable = own.length || can.root || can.visitor ? null : myHost.state === 'unavailable' ? myHost.reason : myHost.state === 'starting' ? 'Your computer is still connecting to the office…' : 'Open this office with the Orchestrator desktop app to have a room of your own here.';
    return { places, myRoomUnavailable };
  }, [hosts, myHost, can.me?.id, can.me?.role]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Step one of hiring: the shared office, or my own room. Nothing is chosen for the person. */
export function WherePicker({ value, onChange, only }: { value: string; onChange: (hostId: string) => void; only?: 'shared' | 'room' }) {
  const { places: all, myRoomUnavailable } = useHirePlaces();
  const { visitor } = useAccess();
  const places = only ? all.filter((p) => (only === 'room' ? p.room : !p.room)) : all;
  // More than one shared machine: each is named, or the choices would read the same.
  const severalShared = places.filter((p) => !p.room).length > 1;
  const severalMine = places.filter((p) => p.mine).length > 1;
  const employees = useOffice((s) => s.employees);
  const count = (hostId: string) => Object.values(employees).filter((e) => !e.archived && e.hostId === hostId).length;
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="hire-where" role="radiogroup" aria-label="Where they work">
        {places.map(({ host, mine, whose, problem }) => (
          <button key={host.id} type="button" role="radio" aria-checked={value === host.id} className={`hire-place${value === host.id ? ' on' : ''}`} onClick={() => onChange(host.id)} data-place={mine ? 'mine' : whose ? 'member' : 'shared'}>
            <span className="row" style={{ gap: 8 }}>
              <span className="strong grow">{mine ? (host.ownerId ? `In my room · on my server ${host.name}` : severalMine ? 'In my room · on this computer' : 'In my room') : whose ? (host.ownerId ? `In ${whose}'s room · on their server ${host.name}` : `In ${whose}'s room`) : severalShared ? `In the shared office · ${host.name}` : 'In the shared office'}</span>
              <Badge tone={problem ? 'warn' : 'good'}>{problem ? 'offline' : 'online'}</Badge>
            </span>
            <span className="small muted">
              {whose
                ? `On ${host.ownerId ? `${host.name}, a server ${whose} brought in` : `${whose}'s computer${host.name === `${whose}'s computer` ? '' : ` (${host.name})`}`}. Theirs: their folders and their Claude account. They sit in ${whose}'s room; ${whose} and the owners can work with them.`
                : mine && host.ownerId
                ? `On ${host.name}, a server you brought in. Yours: its folders and the Claude account there. They sit in your room; only you and the owners can work with them, and they keep working when your computer is off.`
                : mine
                ? `On this computer (${host.name}). Yours: your folders and your Claude account. Others see them in your room; only you and the owners can work with them.`
                : `On the server (${host.name}). Everyone in the office can work with them; they use the server's folders and its Claude account.`}
            </span>
            <span className="small faint">
              {count(host.id)} there now{problem ? ` · ${problem}` : ''}
            </span>
          </button>
        ))}
        {places.length === 0 && (visitor ? <div className="card small muted">A visitor looks around; hiring is for an owner or a colleague.</div> : <div className="card small bad">No machine is available to hire on.</div>)}
      </div>
      {myRoomUnavailable && only !== 'shared' && <div className="small faint">My room is not offered: {myRoomUnavailable}</div>}
    </div>
  );
}

/** The table a desk of the shared office belongs to: desks are named `<table>-a` … `<table>-h`. */
const tableOf = (deskId: string): string => deskId.replace(/-[a-z]$/, '');

/**
 * Which desk they get. In the shared office: any free desk, shown table by table as they stand. In one's own room:
 * a seat there (the room grows to hold it). "Automatic" is always there: next to their project's people, or the next free seat.
 */
export function DeskPicker({ place, value, onChange, room = place.whose ? `${place.whose}'s room` : 'your room' }: { place: HirePlace; value: string | null; onChange: (deskId: string | null) => void; room?: string }) {
  const layout = useOffice((s) => s.layout);
  const employees = useOffice((s) => s.employees);
  const active = useMemo(() => Object.values(employees).filter((e) => !e.archived), [employees]);
  const occupant = (deskId: string) => active.find((e) => e.deskId === deskId);

  const auto = (
    <button type="button" className={`desk-auto${value === null ? ' on' : ''}`} onClick={() => onChange(null)} aria-pressed={value === null}>
      Automatic
    </button>
  );

  const hosts = useOffice((s) => s.hosts);
  if (place.room) {
    // The room is the member's, whichever of their machines the new employee works on: its seats are named after the
    // machine the room stands for, and everyone on any of those machines sits in it.
    const mine = Object.values(hosts).filter((h) => h.memberId === place.host.memberId && h.status !== 'revoked');
    const roomHostId = memberRoomHosts(Object.values(hosts), (id) => active.some((e) => e.hostId === id)).anchor.get(place.host.memberId ?? '') ?? place.host.id;
    const here = active.filter((e) => mine.some((h) => h.id === e.hostId));
    const chosen = here.map((e) => memberSeatOf(e.deskId)?.n ?? 0);
    // The seats the room has now, and one more pair to grow into.
    const seats = Math.min(MEMBER_ROOM_LIMITS.desks, Math.max(2, Math.ceil((here.length + 1) / 2) * 2, (hosts[roomHostId] ?? place.host).room?.desks ?? 0, ...chosen) + 2);
    return (
      <div className="col" style={{ gap: 8 }}>
        <div className="row row-wrap" style={{ gap: 6 }}>
          {auto}
          <span className="small faint">or a seat in {room} — it grows when you pick one beyond its last desk</span>
        </div>
        <div className="desk-tables">
          {Array.from({ length: Math.ceil(seats / 4) }, (_x, pod) => (
            <div key={pod} className="desk-table" aria-label={`Table ${pod + 1}`}>
              <div className="small faint">Table {pod + 1}</div>
              <div className="desk-seats">
                {[1, 2, 3, 4].map((k) => {
                  const n = pod * 4 + k;
                  if (n > seats) return <span key={k} />;
                  const id = memberSeatId(roomHostId, n);
                  const who = occupant(id);
                  return (
                    <button key={k} type="button" className={`desk-seat${value === id ? ' on' : ''}${who ? ' taken' : ''}`} disabled={!!who} onClick={() => onChange(id)} title={who ? `${who.name} sits here` : `Seat ${n}`} data-desk={id}>
                      {who ? who.name.slice(0, 8) : n}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {here.some((e) => !memberSeatOf(e.deskId)) && <div className="small faint">People without a chosen seat ({here.filter((e) => !memberSeatOf(e.deskId)).map((e) => e.name).join(', ')}) take the free seats in order.</div>}
      </div>
    );
  }

  const tables = new Map<string, string[]>();
  for (const d of layout?.desks ?? []) {
    if (d.kind === 'executive') continue;
    tables.set(tableOf(d.id), [...(tables.get(tableOf(d.id)) ?? []), d.id]);
  }
  const free = [...tables.values()].flat().filter((id) => !occupant(id)).length;
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row row-wrap" style={{ gap: 6 }}>
        {auto}
        <span className="small faint">
          or pick a free desk — {free} free. Automatic seats them with their project's people.
        </span>
      </div>
      <div className="desk-tables">
        {[...tables.entries()].map(([table, ids]) => (
          <div key={table} className="desk-table" aria-label={`Table ${table}`}>
            <div className="small faint truncate">{layout?.podLabels?.[table] || `Table ${table.toUpperCase()}`}</div>
            <div className="desk-seats">
              {ids.map((id) => {
                const who = occupant(id);
                return (
                  <button key={id} type="button" className={`desk-seat${value === id ? ' on' : ''}${who ? ' taken' : ''}`} disabled={!!who} onClick={() => onChange(id)} title={who ? `${who.name} sits here` : `Desk ${id}`} data-desk={id}>
                    {who ? who.name.slice(0, 8) : id.slice(-1).toUpperCase()}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {free === 0 && <div className="small bad">Every desk is taken. Add a table in Office → Who sits where, or hire them without a desk (Automatic).</div>}
    </div>
  );
}
