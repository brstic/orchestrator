# Remembering a colleague

When a colleague leaves the office for good, an owner can keep them in it: their room stays where it stood, dark and locked, and in front of its door stands a small memorial — their picture in a black frame with a black ribbon, candles (lit, flickering a little), flowers in a vase and on the floor, and a brass plate with their name and a few words ("Forever in our hearts" unless an owner writes others).

## Using it

- **Put one up:** Menu → People, the member's row → **Remember…**. Shown only to owners.
- **Their picture, the words, taking it down:** the **Remembered** list under the members in the same window — *Add picture… / Change picture…* (JPEG, PNG or WebP; the window makes it at most 720 px and a JPEG before it is sent), the words (one line, 160 characters), *Take down…* (asks first).
- Until there is a picture, the frame shows their room's colour with their initial and name.
- The room's sign says **In memoriam** instead of "Away · locked".
- **Their access is a separate thing.** Putting up a memorial takes nothing away; *Revoke…* does, as always. A remembered member whose access was taken keeps their room (it would otherwise go with their computer); taking the memorial down then takes the room away too.

## How it works

- **Server** (`apps/server/src/memorials.ts`): the list in the office's store (`kv` key `memorials`), each picture beside it (`memorial.photo.<id>`, base64). One memorial per member. A picture is checked by its first bytes (JPEG, PNG, WebP), at most 1.5 MB (`MEMORIAL_LIMITS`). Every change is sent to every window (`{ t: 'memorials' }`, also on connect) and audited.
- **Routes** (`server.ts`, rules in `access.ts`): `GET /api/memorials`, `GET /api/memorials/:id/photo` (anybody in the office; the picture is sent with its own type and `nosniff`); `POST /api/memorials` `{memberId, words}`, `PATCH /api/memorials/:id` `{words}`, `PUT /api/memorials/:id/photo` `{data: base64 or data URL}`, `DELETE /api/memorials/:id` — owners only.
- **Window** (`apps/desktop/src/lib/memorials.ts`): fetches each picture once per version with the window's credential and hands the scene a `blob:` address. `member-room-hosts.ts` keeps a revoked computer's room when its member is remembered (one room per member); `views.ts` marks the room `memorial` and locked.
- **Scene** (`packages/office-3d/src/Memorial.tsx`): `memorialSpot` stands it against the wall beside the door, on the plate's side first, on the first free floor (not on a plant or a sofa: `world.solids`). One `useFrame` moves the flames; a warm point light only when graphics quality is not Low.

## Checked

- `apps/server/test/memorials.test.ts` (store, words, pictures), `apps/server/test/access.test.ts` (owner may change it; colleague and visitor may not; everybody may see it), `apps/desktop/test/memorial-room.test.ts` (the room of a remembered member stays after their computer is revoked).
- Looked at in a development office (`scripts/dev-office.ts --member-room`) with captures: placement beside the door, the picture, the plate, the candles.
- **Not checked:** what a visitor sees when they are not shown that member's computer (then there is no room and no memorial for them); the UI suite.
