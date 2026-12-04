import masterData from "./projects.json";

/**
 * The login field accepts exactly the same shape as the admin user form:
 * lower-case letters, digits, dot, underscore and hyphen, 3–64 characters.
 * Login is the email local part, so the username and email are checked to
 * agree before any account is created.
 */
export const USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;

export type Assignment = {
  username: string;
  email: string;
  projectCode: string;
};

/**
 * Checked-in project codes. Never derive a grant from a project name at
 * runtime: every project-manager grant is an explicit row below.
 */
export const STANDARD_PROJECT_CODES: readonly string[] =
  masterData.projects.map((project) => project.code);

/**
 * One row per direct project grant (28 rows for 18 unique managers). Rows
 * sharing an email collapse into one account with multiple project grants.
 */
export const ASSIGNMENTS: readonly Assignment[] = [
  {
    username: "shreejitnair",
    email: "shreejitnair@nhit.co.in",
    projectCode: "PA",
  },
  {
    username: "shreejitnair",
    email: "shreejitnair@nhit.co.in",
    projectCode: "AS",
  },
  {
    username: "projectmanager.cg",
    email: "projectmanager.cg@nhit.co.in",
    projectCode: "KK",
  },
  {
    username: "projectmanager.cg",
    email: "projectmanager.cg@nhit.co.in",
    projectCode: "GCA",
  },
  {
    username: "sureshnarayanan",
    email: "sureshnarayanan@nhit.co.in",
    projectCode: "BK",
  },
  {
    username: "sureshnarayanan",
    email: "sureshnarayanan@nhit.co.in",
    projectCode: "HHC",
  },
  {
    username: "manishsrivastava",
    email: "manishsrivastava@nhit.co.in",
    projectCode: "CK",
  },
  {
    username: "vivekchoudhary",
    email: "vivekchoudhary@nhit.co.in",
    projectCode: "ACT",
  },
  {
    username: "rohitkumar",
    email: "rohitkumar@nhit.co.in",
    projectCode: "AB",
  },
  {
    username: "ranjaysingh",
    email: "ranjaysingh@nhit.co.in",
    projectCode: "SJ",
  },
  {
    username: "amitrana",
    email: "amitrana@nhit.co.in",
    projectCode: "BW",
  },
  {
    username: "pm.assam",
    email: "pm.assam@nhit.co.in",
    projectCode: "KP",
  },
  {
    username: "pm.assam",
    email: "pm.assam@nhit.co.in",
    projectCode: "KRK",
  },
  {
    username: "ravindranm",
    email: "ravindranm@nhit.co.in",
    projectCode: "LK",
  },
  {
    username: "ravindranm",
    email: "ravindranm@nhit.co.in",
    projectCode: "RKJL",
  },
  {
    username: "maintenancemanager.chk",
    email: "maintenancemanager.chk@nhit.co.in",
    projectCode: "CHK",
  },
  {
    username: "uttamsingh",
    email: "uttamsingh@nhit.co.in",
    projectCode: "OB",
  },
  {
    username: "msantoshkumar",
    email: "msantoshkumar@nhit.co.in",
    projectCode: "MH",
  },
  {
    username: "gmops.bs",
    email: "gmops.bs@nhit.co.in",
    projectCode: "BS",
  },
  {
    username: "krishnarao",
    email: "krishnarao@nhit.co.in",
    projectCode: "GDK",
  },
  {
    username: "krishnarao",
    email: "krishnarao@nhit.co.in",
    projectCode: "RH",
  },
  {
    username: "krishnarao",
    email: "krishnarao@nhit.co.in",
    projectCode: "CM",
  },
  {
    username: "krishnarao",
    email: "krishnarao@nhit.co.in",
    projectCode: "APTNK",
  },
  {
    username: "krishnarao",
    email: "krishnarao@nhit.co.in",
    projectCode: "NR",
  },
  {
    username: "krishnarao",
    email: "krishnarao@nhit.co.in",
    projectCode: "APA",
  },
  {
    username: "projectmanager.rsb",
    email: "projectmanager.rsb@nhit.co.in",
    projectCode: "RS",
  },
  {
    username: "shailendrasinh",
    email: "shailendrasinh@nhit.co.in",
    projectCode: "GMP",
  },
  {
    username: "kuldeepsingh2",
    email: "kuldeepsingh2@nhit.co.in",
    projectCode: "SB",
  },
];

export const HO_ACCOUNT = {
  username: "laxmikhilnani.os",
  email: "laxmikhilnani.os@nhit.co.in",
  displayName: "Laxmi Khilnani",
  roleKey: "HO_USER",
} as const;

export type ProjectManagerAccount = {
  username: string;
  email: string;
  displayName: string;
  projectCodes: string[];
};

/**
 * Validates every explicit grant and returns the unique-email accounts in
 * first-appearance order. Throws rather than guessing when data is malformed.
 */
export function validateAssignments(
  assignments: readonly Assignment[] = ASSIGNMENTS,
): ProjectManagerAccount[] {
  const standardCodes = new Set(STANDARD_PROJECT_CODES);
  const seenGrants = new Set<string>();
  const usernameForEmail = new Map<string, string>();
  const codesForEmail = new Map<string, string[]>();
  const order: string[] = [];

  for (const assignment of assignments) {
    const email = assignment.email.trim().toLowerCase();
    const username = assignment.username.trim().toLowerCase();
    const localPart = email.split("@")[0];

    if (!email.includes("@") || !localPart) {
      throw new Error(`Invalid assignment email: ${assignment.email}`);
    }
    if (username !== localPart) {
      throw new Error(
        `Username "${assignment.username}" must be the email local part for ${email}.`,
      );
    }
    if (!USERNAME_PATTERN.test(username)) {
      throw new Error(
        `Username "${assignment.username}" fails login validation.`,
      );
    }

    const existingUsername = usernameForEmail.get(email);
    if (existingUsername && existingUsername !== username) {
      throw new Error(`Email ${email} maps to more than one username.`);
    }
    usernameForEmail.set(email, username);

    if (!standardCodes.has(assignment.projectCode)) {
      throw new Error(`Unknown project code: ${assignment.projectCode}`);
    }

    const grantKey = `${email}\u0000${assignment.projectCode}`;
    if (seenGrants.has(grantKey)) {
      throw new Error(
        `Duplicate grant for ${email} on ${assignment.projectCode}.`,
      );
    }
    seenGrants.add(grantKey);

    let codes = codesForEmail.get(email);
    if (!codes) {
      codes = [];
      codesForEmail.set(email, codes);
      order.push(email);
    }
    codes.push(assignment.projectCode);
  }

  const covered = new Set(
    assignments.map((assignment) => assignment.projectCode),
  );
  const missing = STANDARD_PROJECT_CODES.filter((code) => !covered.has(code));
  if (missing.length > 0) {
    throw new Error(`Missing standard project codes: ${missing.join(", ")}`);
  }

  return order.map((email) => {
    const username = usernameForEmail.get(email)!;
    return {
      username,
      email,
      displayName: username,
      projectCodes: [...codesForEmail.get(email)!].sort(),
    };
  });
}

export const PROJECT_MANAGER_ACCOUNTS: readonly ProjectManagerAccount[] =
  validateAssignments(ASSIGNMENTS);
