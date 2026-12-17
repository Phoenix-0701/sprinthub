import type { Race, RaceDistance } from '@prisma/client';

type DistanceWindow = Pick<
  RaceDistance,
  'timingClosedAt' | 'timingCanceledAt'
> & {
  race: Pick<
    Race,
    | 'status'
    | 'registrationOpensAt'
    | 'registrationDeadline'
    | 'eventDate'
    | 'seatAllocationLockedAt'
  >;
};
// A delayed signed IPN may refer to an earlier instant in the same registration window.
export function seatsOpenAt(d: DistanceWindow, at: Date, historical = false) {
  const r = d.race;
  if (
    !r.registrationOpensAt ||
    !r.registrationDeadline ||
    !r.eventDate ||
    at < r.registrationOpensAt ||
    at >= r.registrationDeadline ||
    at >= r.eventDate ||
    d.timingCanceledAt ||
    d.timingClosedAt
  )
    return false;
  if (r.status === 'APPROVED' || r.status === 'OPEN_REGISTRATION') return true;
  return (
    historical &&
    r.status === 'CLOSED_REGISTRATION' &&
    r.seatAllocationLockedAt !== null &&
    at < r.seatAllocationLockedAt
  );
}
