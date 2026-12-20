import { Prisma } from '@prisma/client';
export const profileSelect = {
  id: true,
  email: true,
  fullName: true,
  googleSubject: true,
  passwordChangedAt: true,
  gender: true,
  dateOfBirth: true,
  phone: true,
  accountStatus: true,
  emailVerifiedAt: true,
  emergencyContactName: true,
  emergencyContactPhone: true,
  emergencyContactRelation: true,
  runner: { select: { nationality: true, club: true } },
  organizer: { select: { id: true } },
  raceStaff: { select: { title: true } },
} satisfies Prisma.UserSelect;
export type ProfileRow = Prisma.UserGetPayload<{
  select: typeof profileSelect;
}>;
export function profile(row: ProfileRow) {
  return {
    id: row.id,
    email: row.email,
    hoTen: row.fullName,
    googleLinked: !!row.googleSubject,
    hasPassword: !!row.passwordChangedAt,
    gioiTinh: row.gender,
    ngaySinh: row.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    sdt: row.phone,
    trangThaiTK: row.accountStatus,
    emailVerifiedAt: row.emailVerifiedAt,
    quocTich: row.runner?.nationality ?? null,
    cauLacBo: row.runner?.club ?? null,
    tenLHKC: row.emergencyContactName,
    sdtLHKC: row.emergencyContactPhone,
    quanHeLHKC: row.emergencyContactRelation,
    roles: [
      ...(row.runner ? ['RUNNER'] : []),
      ...(row.organizer ? ['ORGANIZER'] : []),
      ...(row.raceStaff ? [row.raceStaff.title] : []),
    ],
  };
}
