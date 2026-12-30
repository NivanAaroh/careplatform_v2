CREATE TABLE IF NOT EXISTS organizations (
  id serial PRIMARY KEY, name text NOT NULL, currency text NOT NULL DEFAULT 'INR', support_email text NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY, org_id int NOT NULL REFERENCES organizations, email text NOT NULL UNIQUE, name text NOT NULL,
  password_hash text NOT NULL, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_roles (
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('super_admin','admin','doctor','care_team','patient')),
  PRIMARY KEY (user_id, role)
);
CREATE TABLE IF NOT EXISTS role_permissions (
  org_id int NOT NULL REFERENCES organizations, role text NOT NULL, permission text NOT NULL,
  PRIMARY KEY (org_id, role, permission)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS patients (
  id serial PRIMARY KEY, org_id int NOT NULL REFERENCES organizations, user_id int NOT NULL UNIQUE REFERENCES users,
  dob date NOT NULL, sex text NOT NULL, phone text NOT NULL DEFAULT '', address text NOT NULL DEFAULT '',
  allergies text NOT NULL DEFAULT '', doctor_id int REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS care_team (
  patient_id int NOT NULL REFERENCES patients, user_id int NOT NULL REFERENCES users, PRIMARY KEY (patient_id, user_id)
);
CREATE TABLE IF NOT EXISTS appointments (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, doctor_id int NOT NULL REFERENCES users,
  starts_at timestamptz NOT NULL, minutes int NOT NULL DEFAULT 30, type text NOT NULL CHECK (type IN ('consultation','follow_up')),
  status text NOT NULL CHECK (status IN ('requested','scheduled','completed','cancelled','no_show')),
  reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS appointment_slot ON appointments (doctor_id, starts_at) WHERE status IN ('requested','scheduled');
CREATE TABLE IF NOT EXISTS medical_records (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, author_id int NOT NULL REFERENCES users,
  title text NOT NULL, details text NOT NULL, visible_to_patient boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS clinical_notes (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, author_id int NOT NULL REFERENCES users,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS modules (
  id serial PRIMARY KEY, org_id int NOT NULL REFERENCES organizations, name text NOT NULL, description text NOT NULL DEFAULT '',
  fields jsonb NOT NULL DEFAULT '[]', active boolean NOT NULL DEFAULT true, UNIQUE (org_id, name)
);
CREATE TABLE IF NOT EXISTS assignments (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, module_id int NOT NULL REFERENCES modules,
  assigned_by int NOT NULL REFERENCES users, settings jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_module ON assignments (patient_id, module_id) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS care_plans (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, author_id int NOT NULL REFERENCES users,
  title text NOT NULL, goals text NOT NULL, instructions text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS check_ins (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, wellbeing int NOT NULL CHECK (wellbeing BETWEEN 1 AND 5),
  note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agents (
  id serial PRIMARY KEY, org_id int NOT NULL REFERENCES organizations, name text NOT NULL, description text NOT NULL DEFAULT '',
  system_prompt text NOT NULL, instructions text NOT NULL DEFAULT '', provider text NOT NULL, model text NOT NULL,
  module_id int REFERENCES modules, share_care_context boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','testing','published','paused','archived')),
  tested_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_assignments (
  agent_id int NOT NULL REFERENCES agents, patient_id int NOT NULL REFERENCES patients, assigned_by int NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (agent_id, patient_id)
);
-- patient_id is NULL for admin test conversations.
CREATE TABLE IF NOT EXISTS messages (
  id serial PRIMARY KEY, agent_id int NOT NULL REFERENCES agents, patient_id int REFERENCES patients,
  user_id int NOT NULL REFERENCES users, role text NOT NULL CHECK (role IN ('user','assistant')), content text NOT NULL,
  input_tokens int NOT NULL DEFAULT 0, output_tokens int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS invoices (
  id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES patients, description text NOT NULL,
  amount_cents int NOT NULL CHECK (amount_cents > 0), due_date date NOT NULL, void boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payments (
  id serial PRIMARY KEY, invoice_id int NOT NULL REFERENCES invoices, amount_cents int NOT NULL CHECK (amount_cents > 0),
  method text NOT NULL, reference text NOT NULL DEFAULT '', recorded_by int NOT NULL REFERENCES users,
  paid_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notifications (
  id serial PRIMARY KEY, user_id int NOT NULL REFERENCES users, title text NOT NULL, link text NOT NULL DEFAULT '',
  read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_log (
  id serial PRIMARY KEY, user_id int NOT NULL REFERENCES users, action text NOT NULL, entity_id int,
  created_at timestamptz NOT NULL DEFAULT now()
);
