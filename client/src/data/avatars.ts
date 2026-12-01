export interface CustomerAvatarOption {
  id: string;
  label: string;
  src: string;
}

export const DEFAULT_AVATAR_ID = "avatar-01";

export const CUSTOMER_AVATARS: CustomerAvatarOption[] = [
  { id: "avatar-01", label: "Physician 1", src: "/avatars/avatar-01.png" },
  { id: "avatar-02", label: "Specialist 2", src: "/avatars/avatar-02.png" },
  { id: "avatar-03", label: "Surgeon 3", src: "/avatars/avatar-03.png" },
  { id: "avatar-04", label: "Clinician 4", src: "/avatars/avatar-04.png" },
  { id: "avatar-05", label: "Senior MD 5", src: "/avatars/avatar-05.png" },
  { id: "avatar-06", label: "Nurse 6", src: "/avatars/avatar-06.png" },
  { id: "avatar-07", label: "Nursing Lead 7", src: "/avatars/avatar-07.png" },
  { id: "avatar-08", label: "Director 8", src: "/avatars/avatar-08.png" },
  { id: "avatar-09", label: "Resident 9", src: "/avatars/avatar-09.png" },
  { id: "avatar-10", label: "Consultant 10", src: "/avatars/avatar-10.png" },
  { id: "avatar-11", label: "Doctor 11", src: "/avatars/avatar-11.png" },
  { id: "avatar-12", label: "Coordinator 12", src: "/avatars/avatar-12.png" },
  { id: "avatar-13", label: "Chief MD 13", src: "/avatars/avatar-13.png" },
  { id: "avatar-14", label: "Clinician 14", src: "/avatars/avatar-14.png" },
  { id: "avatar-15", label: "Specialist 15", src: "/avatars/avatar-15.png" },
  { id: "avatar-16", label: "Scrub Nurse 16", src: "/avatars/avatar-16.png" },
  { id: "avatar-17", label: "Doctor 17", src: "/avatars/avatar-17.png" },
  { id: "avatar-18", label: "Physician 18", src: "/avatars/avatar-18.png" },
  { id: "avatar-19", label: "Executive 19", src: "/avatars/avatar-19.png" },
  { id: "avatar-20", label: "Practitioner 20", src: "/avatars/avatar-20.png" },
  { id: "avatar-21", label: "Clinician 21", src: "/avatars/avatar-21.png" },
  { id: "avatar-22", label: "Surgeon 22", src: "/avatars/avatar-22.png" },
  { id: "avatar-23", label: "Doctor 23", src: "/avatars/avatar-23.png" },
  { id: "avatar-24", label: "Physician 24", src: "/avatars/avatar-24.png" },
  { id: "avatar-25", label: "Manager 25", src: "/avatars/avatar-25.png" },
];

export function isValidAvatarId(id?: string | null): id is string {
  return Boolean(id && CUSTOMER_AVATARS.some((avatar) => avatar.id === id));
}

export function getAvatarById(id?: string | null): CustomerAvatarOption {
  if (id) {
    const found = CUSTOMER_AVATARS.find((avatar) => avatar.id === id);
    if (found) return found;
  }
  return CUSTOMER_AVATARS[0];
}
