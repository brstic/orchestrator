/**
 * The office's room without its drawing: where things and people are, how far a sound carries, how a layout is edited.
 * Nothing here may import three.js or React Three Fiber, however far down: the pages without a 3D room — a phone's, the
 * chat view — are built from it (docs/PHONE.md; `test/room-without-3d.test.ts` reads the imports).
 */
export type * from './types.ts';
export { buildWorld, deskPods, type Box, type DeskPod, type World } from './world.ts';
export * from './layout-edit.ts';
export { withMemberRooms, memberRoomTitle, memberDeskCount, MEMBER_DESK_CAP, type EffectiveLayout, type MemberHost, type MemberOffice, type MemberRoom, type MemberHall } from './member-rooms.ts';
export { ownerPosition, employeeLookedAt, employeesAwayNear, reportPlaces } from './places.ts';
export { ownerOutside } from './city/together.ts';
export { HIFI_FAR, HIFI_FLOOR, HIFI_NEAR, hifiFalloff, hifiLoudnessAt, hifiPosition } from './hifi-sound.ts';
export { CRACK_FAR, CRACK_NEAR, VOICE_FAR, VOICE_NEAR, crackFalloff, voiceFalloff } from './voice-sound.ts';
export { paceView, powerSaving, isWarm, type PowerSaving } from './pace-view.ts';
