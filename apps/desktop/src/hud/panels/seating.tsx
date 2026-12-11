import { useState } from 'react';
import type { Employee, OfficeLayout } from '@orchestrator/contracts';
import { MEMBER_ROOM_LIMITS } from '@orchestrator/contracts';
import { Avatar } from '@orchestrator/ui';
import { api } from '../../lib/api.ts';
import { useAccess } from '../../lib/access.ts';
import { useOffice } from '../../lib/store.ts';
import { act } from '../core.tsx';
import { Glyph } from '../glyph.tsx';

const podOf = (deskId: string): string => deskId.replace(/-[a-z]$/, '');

/**
 * A table's seats the way they stand in the office: the row on the far side first, then the row facing it, each from
 * left to right — so the card looks like the table seen from above. A place in the grid with no desk is `null`.
 */
export function seatsAsTheyStand(desks: OfficeLayout['desks']): { columns: number; cells: Array<OfficeLayout['desks'][number] | null> } {
  const round = (n: number) => Math.round(n * 10) / 10;
  const xs = [...new Set(desks.map((d) => round(d.x)))].sort((a, b) => a - b);
  const zs = [...new Set(desks.map((d) => round(d.z)))].sort((a, b) => a - b);
  // Anything that is not a plain grid (a table somebody rearranged by hand) is shown in the order of its seats.
  if (xs.length * zs.length > 12 || xs.length > 4) return { columns: 2, cells: desks };
  const cells = zs.flatMap((z) => xs.map((x) => desks.find((d) => round(d.x) === x && round(d.z) === z) ?? null));
  return { columns: Math.max(1, xs.length), cells };
}

/**
 * Who sits where. Every table (a desk pod) is a card: what is written on it, its seats and who
 * is in each. Drag a person onto another seat to move them (onto someone else: the two swap),
 * or onto "No desk" to stand them up. Only where people are shown changes — never their work.
 */
export function Seating({ layout, arrange = true }: { layout: OfficeLayout; arrange?: boolean }) {
  const can = useAccess();
  const employees = useOffice((s) => s.employees);
  const projects = useOffice((s) => s.projects);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const people = Object.values(employees).filter((e) => !e.archived);
  const at = new Map(people.filter((e) => e.deskId).map((e) => [e.deskId!, e]));
  const pods = new Map<string, OfficeLayout['desks']>();
  for (const d of layout.desks) {
    if (d.kind === 'executive') continue;
    const list = pods.get(podOf(d.id)) ?? [];
    list.push(d);
    pods.set(podOf(d.id), list);
  }
  // Someone in a member's own room has a seat there (the room is that member's to arrange), so they are not "without a desk".
  const hosts = useOffice((s) => s.hosts);
  const inRooms = people.filter((e) => !!hosts[e.hostId ?? '']?.memberId);
  const standing = people.filter((e) => !hosts[e.hostId ?? '']?.memberId && (!e.deskId || !layout.desks.some((d) => d.id === e.deskId)));

  const move = (employeeId: string, deskId: string | null) => {
    const who = employees[employeeId];
    if (!who || (who.deskId ?? null) === deskId) return;
    const there = deskId ? at.get(deskId) : undefined;
    void act(() => api('PATCH', `/employees/${employeeId}`, { deskId }), deskId ? (there ? `${who.name} and ${there.name} swapped seats` : `${who.name} moved`) : `${who.name} has no desk now`);
  };
  const dropOn = (target: string) => ({
    onDragOver: (ev: React.DragEvent) => {
      if (!drag) return;
      ev.preventDefault();
      setOver(target);
    },
    onDragLeave: () => setOver((o) => (o === target ? null : o)),
    onDrop: (ev: React.DragEvent) => {
      ev.preventDefault();
      const id = ev.dataTransfer.getData('text/orch-employee') || drag;
      setDrag(null);
      setOver(null);
      if (id) move(id, target === 'none' ? null : target);
    },
  });
  const chip = (e: Employee) => (
    <span
      className="seat-chip"
      draggable
      data-employee={e.name}
      onDragStart={(ev) => {
        ev.dataTransfer.setData('text/orch-employee', e.id);
        ev.dataTransfer.effectAllowed = 'move';
        setDrag(e.id);
      }}
      onDragEnd={() => {
        setDrag(null);
        setOver(null);
      }}
      title={`${e.name} — ${e.title}${e.projectId && projects[e.projectId] ? ` · ${projects[e.projectId]!.name}` : ''}. Drag to another seat.`}
    >
      <Avatar appearance={e.appearance} size={18} />
      <span className="truncate">{e.name}</span>
    </span>
  );

  // A table's head: what is written on it (an owner writes it here), how many sit there, a seat more, take it away.
  const head = (pod: string, desks: Array<{ id: string }>, seated: number) => {
    const saved = layout.podLabels?.[pod] ?? '';
    const text = labels[pod] ?? saved;
    return (
      <div className="seat-head">
        {!arrange ? (
          <span className="seat-head-title grow truncate">{saved || `Table ${pod}`}</span>
        ) : (
        <input
          className="seat-label"
          value={text}
          maxLength={40}
          placeholder={`Table ${pod}`}
          title="Write something on the table: it stands on it in the office"
          aria-label={`Label of table ${pod}`}
          onChange={(ev) => setLabels({ ...labels, [pod]: ev.target.value })}
          onBlur={() => text.trim() !== saved && void act(() => api('PUT', `/layout/pods/${pod}/label`, { label: text }), text.trim() ? 'Written on the table' : 'Label removed')}
          onKeyDown={(ev) => ev.key === 'Enter' && (ev.target as HTMLInputElement).blur()}
        />
        )}
        <span className="seat-count" title="Seated / seats">
          {seated}/{desks.length}
        </span>
        {arrange && (
        <button type="button" className="icon-btn" data-add-seat disabled={desks.length >= 6} title={desks.length >= 6 ? 'A table has at most six seats' : 'Add a seat to this table'} aria-label={`Add a seat to table ${pod}`} onClick={() => void act(() => api('POST', `/layout/pods/${pod}/desks`, {}), 'A seat was added')}>
          <Glyph name="plus" size={14} />
        </button>
        )}
        {arrange && seated === 0 && (
          <button type="button" className="icon-btn icon-btn-danger" data-remove-table title="Take this empty table off the floor (Rooms and furniture → Add a table puts one back)" aria-label={`Remove table ${pod}`} onClick={() => void act(() => api('POST', '/layout/desks/remove', { ids: desks.map((d) => d.id) }), 'Table removed')}>
            <Glyph name="trash" size={14} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="small faint" style={{ marginBottom: 10 }}>
        Drag a person to another seat; onto someone, the two swap.
      </div>
      <div className="seat-tables">
        {[...pods.entries()].filter(([, desks]) => desks.some((d) => at.has(d.id))).map(([pod, desks]) => {
          const seated = desks.filter((d) => at.has(d.id)).length;
          const stand = seatsAsTheyStand(desks);
          return (
            <div key={pod} className="seat-table" data-pod={pod}>
              {head(pod, desks, seated)}
              <div className="seat-grid" style={{ gridTemplateColumns: `repeat(${stand.columns}, minmax(0, 1fr))` }}>
                {stand.cells.map((d, i) => {
                  if (!d) return <div key={`gap-${i}`} className="seat seat-gap" aria-hidden="true" />;
                  const e = at.get(d.id);
                  return (
                    <div key={d.id} className={`seat ${over === d.id ? 'seat-over' : ''} ${e ? '' : 'seat-empty'}`} data-desk={d.id} {...dropOn(d.id)}>
                      {e ? (
                        chip(e)
                      ) : (
                        <>
                          <span className="seat-free">free</span>
                          {arrange && <button className="seat-x" title="Remove this empty seat" aria-label={`Remove seat ${d.id}`} onClick={() => void act(() => api('DELETE', `/layout/desks/${d.id}`), 'Seat removed')}>
                            ✕
                          </button>}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {/* Tables nobody sits at: one box of short lines, not a card of "free" seats each. Dropping someone on a
            line seats them at that table. */}
        {[...pods.values()].some((desks) => !desks.some((d) => at.has(d.id))) && (
          <div className="seat-table seat-empties" data-empty-tables>
            <div className="seat-head-title">
              Empty tables <span className="seat-count">{[...pods.values()].filter((desks) => !desks.some((d) => at.has(d.id))).length}</span>
            </div>
            {[...pods.entries()].filter(([, desks]) => !desks.some((d) => at.has(d.id))).map(([pod, desks]) => (
              <div key={pod} className={`seat-empty-line ${over === desks[0]!.id ? 'seat-over' : ''}`} data-pod={pod} data-desk={desks[0]!.id} {...dropOn(desks[0]!.id)}>
                {head(pod, desks, 0)}
              </div>
            ))}
          </div>
        )}
        <div className={`seat-table seat-none ${over === 'none' ? 'seat-over' : ''}`} {...dropOn('none')}>
          <div className="seat-head-title">No desk</div>
          <div className="small faint">Drop someone here to stand them up.</div>
          <div className="row row-wrap" style={{ gap: 6 }}>
            {standing.map((e) => (
              <span key={e.id}>{chip(e)}</span>
            ))}
            {standing.length === 0 && <span className="small faint">Everyone has a seat.</span>}
          </div>
        </div>
        {(inRooms.length > 0 || (can.owner && Object.values(hosts).some((h) => !!h.memberId && h.status !== 'revoked'))) && (
          <div className="seat-table" data-in-rooms>
            <div className="seat-head-title">In members' own rooms</div>
            <div className="small faint">Their member arranges them (My room){can.owner ? '; an owner can give a room more seats' : ''}.</div>
            {can.owner && <RoomSeats />}
            <div className="row row-wrap" style={{ gap: 6 }}>
              {inRooms.map((e) => (
                <span key={e.id} className="seat-chip" title={`${e.name} — on ${hosts[e.hostId ?? '']?.memberName ?? 'a member'}'s computer`}>
                  <Avatar appearance={e.appearance} size={18} />
                  <span className="truncate">{e.name}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Seats in the members' rooms, for an owner: each open room with how many seats it has, and two more (or two fewer,
 * down to who sits there) — `PUT /members/:id/room/desks`. The rest of a room is its member's to arrange.
 */
function RoomSeats() {
  const hosts = useOffice((s) => s.hosts);
  const employees = useOffice((s) => s.employees);
  const me = useOffice((s) => s.me);
  const rooms = new Map<string, { name: string; desks: number; people: number }>();
  for (const h of Object.values(hosts)) {
    if (!h.memberId || h.status === 'revoked' || h.memberId === me?.id || h.room?.locked) continue;
    const people = Object.values(employees).filter((e) => !e.archived && hosts[e.hostId ?? '']?.memberId === h.memberId).length;
    const now = rooms.get(h.memberId);
    const desks = Math.max(h.room?.desks ?? 0, Math.max(2, Math.ceil(people / 2) * 2));
    rooms.set(h.memberId, { name: h.memberName ?? 'A member', desks: Math.max(now?.desks ?? 0, desks), people });
  }
  if (!rooms.size) return null;
  const set = (id: string, desks: number) => void act(() => api('PUT', `/members/${encodeURIComponent(id)}/room/desks`, { desks }), 'Room changed');
  return (
    <div className="col" style={{ gap: 6 }} data-room-seats>
      {[...rooms.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([id, r]) => (
        <div key={id} className="row" style={{ gap: 8, alignItems: 'center' }} data-room-seats-of={r.name}>
          <span className="grow small">
            {r.name}'s room · <span className="k-num">{r.desks}</span> seats · {r.people} {r.people === 1 ? 'person' : 'people'}
          </span>
          <button type="button" className="btn btn-default btn-sm" disabled={r.desks - 2 < Math.max(2, r.people)} onClick={() => set(id, r.desks - 2)} title="Two seats fewer (not fewer than who sits there)" aria-label={`Two seats fewer in ${r.name}'s room`}>
            −2
          </button>
          <button type="button" className="btn btn-default btn-sm" disabled={r.desks >= MEMBER_ROOM_LIMITS.desks} onClick={() => set(id, r.desks + 2)} title={`Two more seats (up to ${MEMBER_ROOM_LIMITS.desks})`} aria-label={`Two more seats in ${r.name}'s room`}>
            +2
          </button>
        </div>
      ))}
    </div>
  );
}
