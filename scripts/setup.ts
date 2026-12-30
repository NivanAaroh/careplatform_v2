// Creates the schema, the organization and the first Super Admin. Safe to re-run.
import { migrate, one, pool, tx, createOrganization } from "../server/db.ts";
import { hashPassword } from "../server/auth.ts";

const email = process.env.SUPERADMIN_EMAIL?.toLowerCase();
const password = process.env.SUPERADMIN_PASSWORD;
if (!email || !password || password.length < 10) {
  console.error("Set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD (10+ characters) in .env");
  process.exit(1);
}
await migrate();
if (await one("SELECT 1 FROM users LIMIT 1")) console.log("Already set up.");
else {
  const hash = await hashPassword(password);
  await tx(async (q) => {
    const org = await createOrganization(q, process.env.ORG_NAME || "Demo Clinic");
    const [u] = await q("INSERT INTO users (org_id,email,name,password_hash) VALUES ($1,$2,'Platform Owner',$3) RETURNING id", [org, email, hash]);
    await q("INSERT INTO user_roles VALUES ($1,'super_admin')", [u.id]);
  });
  console.log(`Created Super Admin ${email}`);
}
await pool.end();
