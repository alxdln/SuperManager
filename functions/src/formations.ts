export type ServerPlayerPosition = 'GK' | 'DEF' | 'MID' | 'FWD';

export type ServerTacticalFormation =
  | '3-4-3'
  | '3-5-2'
  | '3-6-1'
  | '4-3-3'
  | '4-4-2'
  | '4-5-1'
  | '5-3-2'
  | '5-2-3';

export interface ServerFormationSlot {
  slotId: string;
  label: string;
  position: ServerPlayerPosition;
}

export const SERVER_FORMATIONS: Record<
  ServerTacticalFormation,
  { name: ServerTacticalFormation; slots: ServerFormationSlot[] }
> = {
  '3-4-3': {
    name: '3-4-3',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'cb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'lm', label: 'MS', position: 'MID' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'rm', label: 'MD', position: 'MID' },
      { slotId: 'lw', label: 'AS', position: 'FWD' },
      { slotId: 'st', label: 'AC', position: 'FWD' },
      { slotId: 'rw', label: 'AD', position: 'FWD' },
    ],
  },
  '3-5-2': {
    name: '3-5-2',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'cb', label: 'LIB', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'lwb', label: 'WB-S', position: 'MID' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'cam', label: 'MO', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'rwb', label: 'WB-D', position: 'MID' },
      { slotId: 'ls', label: 'AC', position: 'FWD' },
      { slotId: 'rs', label: 'AC', position: 'FWD' },
    ],
  },
  '3-6-1': {
    name: '3-6-1',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'cb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'lm', label: 'MS', position: 'MID' },
      { slotId: 'ldm', label: 'MDC', position: 'MID' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'rdm', label: 'MDC', position: 'MID' },
      { slotId: 'rm', label: 'MD', position: 'MID' },
      { slotId: 'st', label: 'AC', position: 'FWD' },
    ],
  },
  '4-3-3': {
    name: '4-3-3',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lb', label: 'FS', position: 'DEF' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'rb', label: 'FD', position: 'DEF' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'cm', label: 'MDC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'lw', label: 'AS', position: 'FWD' },
      { slotId: 'st', label: 'AC', position: 'FWD' },
      { slotId: 'rw', label: 'AD', position: 'FWD' },
    ],
  },
  '4-4-2': {
    name: '4-4-2',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lb', label: 'FS', position: 'DEF' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'rb', label: 'FD', position: 'DEF' },
      { slotId: 'lm', label: 'MS', position: 'MID' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'rm', label: 'MD', position: 'MID' },
      { slotId: 'ls', label: 'AC', position: 'FWD' },
      { slotId: 'rs', label: 'AC', position: 'FWD' },
    ],
  },
  '4-5-1': {
    name: '4-5-1',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lb', label: 'FS', position: 'DEF' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'rb', label: 'FD', position: 'DEF' },
      { slotId: 'lm', label: 'MS', position: 'MID' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'cm', label: 'MDC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'rm', label: 'MD', position: 'MID' },
      { slotId: 'st', label: 'AC', position: 'FWD' },
    ],
  },
  '5-3-2': {
    name: '5-3-2',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lwb', label: 'LWB', position: 'DEF' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'cb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'rwb', label: 'RWB', position: 'DEF' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'cm', label: 'MC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'ls', label: 'AC', position: 'FWD' },
      { slotId: 'rs', label: 'AC', position: 'FWD' },
    ],
  },
  '5-2-3': {
    name: '5-2-3',
    slots: [
      { slotId: 'gk', label: 'POR', position: 'GK' },
      { slotId: 'lwb', label: 'LWB', position: 'DEF' },
      { slotId: 'lcb', label: 'FC', position: 'DEF' },
      { slotId: 'cb', label: 'FC', position: 'DEF' },
      { slotId: 'rcb', label: 'FC', position: 'DEF' },
      { slotId: 'rwb', label: 'RWB', position: 'DEF' },
      { slotId: 'lcm', label: 'MC', position: 'MID' },
      { slotId: 'rcm', label: 'MC', position: 'MID' },
      { slotId: 'lw', label: 'AS', position: 'FWD' },
      { slotId: 'st', label: 'AC', position: 'FWD' },
      { slotId: 'rw', label: 'AD', position: 'FWD' },
    ],
  },
};

export function isValidServerFormation(formation: unknown): formation is ServerTacticalFormation {
  return typeof formation === 'string' && Object.prototype.hasOwnProperty.call(SERVER_FORMATIONS, formation);
}

export function getFormationSlotMap(
  formation: ServerTacticalFormation
): Map<string, ServerFormationSlot> {
  const map = new Map<string, ServerFormationSlot>();
  for (const slot of SERVER_FORMATIONS[formation].slots) {
    map.set(slot.slotId, slot);
  }
  return map;
}
