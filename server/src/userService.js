const bcrypt = require('bcryptjs');
const { sql } = require('./db');

// Same phone format the Laravel API enforces: (123) 456-7890
const PHONE_REGEX = /^\(\d{3}\) \d{3}-\d{4}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_ROLE_TYPE = 5; // same default role Laravel gives a newly added user

class ValidationError extends Error {}

function clean(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function toInt(value) {
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

// Request body uses the same nested shape as the Laravel API:
// { contact_information: {...}, satsang_information: {...} }
function readUserPayload(body) {
  const contact = (body && body.contact_information) || {};
  const satsang = (body && body.satsang_information) || {};

  return {
    firstName: clean(contact.f_name),
    middleName: clean(contact.m_name),
    lastName: clean(contact.l_name),
    email: clean(contact.email).toLowerCase(),
    dob: clean(contact.date_of_birth),
    password: contact.password == null ? '' : String(contact.password),
    cellPhone: clean(contact.cell_phone),
    homePhone: clean(contact.home_phone),
    address: clean(contact.home_address),
    apartment: clean(contact.apartment),
    city: clean(contact.city),
    state: clean(contact.state),
    country: clean(contact.country),
    zip: clean(contact.zip_code),
    regionId: toInt(contact.region_id),
    centerId: toInt(contact.center_id),
    wingId: toInt(satsang.current_wing),
    schoolYear: toInt(satsang.school_year),
    gender: clean(satsang.gender),
    groupId: toInt(satsang.group),
  };
}

// Returns the first problem found (like Laravel's `errors()->first()`), or null.
function validateUser(user, { isCreate }) {
  const required = [
    [user.firstName, 'First name is required'],
    [user.lastName, 'Last name is required'],
    [user.dob, 'Date of birth is required'],
    [user.regionId, 'Region is required'],
    [user.centerId, 'Center is required'],
    [user.wingId, 'Wing is required'],
    [user.schoolYear, 'School year is required'],
    [user.gender, 'Gender is required'],
    [user.groupId, 'Group is required'],
  ];
  if (isCreate) required.push([user.password, 'Password is required']);

  for (const [value, message] of required) {
    if (value === '' || value === null) return message;
  }

  if (!DATE_REGEX.test(user.dob) || Number.isNaN(new Date(user.dob).getTime())) {
    return 'Date of birth must be a valid date (YYYY-MM-DD)';
  }
  if (new Date(user.dob) > new Date()) return 'Date of birth cannot be in the future';
  if (user.email && !EMAIL_REGEX.test(user.email)) return 'Please provide a valid email.';
  if (user.cellPhone && !PHONE_REGEX.test(user.cellPhone)) return 'Please provide a valid cell phone number.';
  if (user.homePhone && !PHONE_REGEX.test(user.homePhone)) return 'Please provide a valid home phone number.';

  return null;
}

async function isEmailTaken(pool, email, excludeUserId) {
  if (!email) return false;
  const request = pool.request().input('email', sql.NVarChar, email);
  let query = 'SELECT TOP 1 id FROM users WHERE LOWER(email) = @email';
  if (excludeUserId) {
    request.input('excludeId', sql.BigInt, excludeUserId);
    query += ' AND id <> @excludeId';
  }
  const result = await request.query(query);
  return result.recordset.length > 0;
}

// Binds every editable profile column onto a request, so INSERT and UPDATE share one list.
function bindProfileColumns(request, user) {
  return request
    .input('FirstName', sql.NVarChar, user.firstName)
    .input('MiddleName', sql.NVarChar, user.middleName)
    .input('LastName', sql.NVarChar, user.lastName)
    .input('email', sql.NVarChar, user.email || null)
    .input('DOB', sql.Date, user.dob)
    .input('region_id', sql.Int, user.regionId)
    .input('center_id', sql.Int, user.centerId)
    .input('Address1', sql.NVarChar, user.address)
    .input('Apartment', sql.NVarChar, user.apartment)
    .input('City', sql.NVarChar, user.city)
    .input('State', sql.NVarChar, user.state)
    .input('Country', sql.NVarChar, user.country)
    .input('ZIP', sql.NVarChar, user.zip)
    .input('PhoneHome', sql.NVarChar, user.homePhone)
    .input('PhoneCell', sql.NVarChar, user.cellPhone)
    .input('personalWing', sql.Int, user.wingId)
    .input('SchoolYear', sql.Int, user.schoolYear)
    .input('Gender', sql.NVarChar, user.gender)
    .input('group_id', sql.Int, user.groupId);
}

const PROFILE_COLUMNS = [
  'FirstName', 'MiddleName', 'LastName', 'email', 'DOB', 'region_id', 'center_id',
  'Address1', 'Apartment', 'City', 'State', 'Country', 'ZIP', 'PhoneHome', 'PhoneCell',
  'personalWing', 'SchoolYear', 'Gender', 'group_id',
];

async function hashPassword(password) {
  const hash = await bcrypt.hash(password, 10);
  // bcryptjs writes "$2b$", Laravel writes "$2y$". The algorithm is identical, so store
  // the Laravel prefix and the same password works on both the Node and Laravel APIs.
  return hash.replace(/^\$2b\$/, '$2y$');
}

async function createUser(pool, body) {
  const user = readUserPayload(body);
  const problem = validateUser(user, { isCreate: true });
  if (problem) throw new ValidationError(problem);
  if (await isEmailTaken(pool, user.email)) throw new ValidationError('This email is already exist');

  const request = bindProfileColumns(pool.request(), user)
    .input('password', sql.NVarChar, await hashPassword(user.password))
    .input('user_role_type', sql.Int, DEFAULT_ROLE_TYPE)
    .input('user_status', sql.SmallInt, 1);

  const columns = [...PROFILE_COLUMNS, 'password', 'user_role_type', 'user_status'];
  const result = await request.query(`
    INSERT INTO users (${columns.join(', ')}, mandal_id, created_at, updated_at)
    OUTPUT INSERTED.id
    VALUES (${columns.map((c) => `@${c}`).join(', ')}, '', GETDATE(), GETDATE())
  `);

  return { record_id: String(result.recordset[0].id) };
}

async function updateUser(pool, body) {
  const recordId = toInt(body && body.record_id);
  if (!recordId) throw new ValidationError('record_id is required');

  const existing = await pool.request().input('id', sql.BigInt, recordId).query('SELECT id FROM users WHERE id = @id');
  if (!existing.recordset.length) return null;

  const user = readUserPayload(body);
  const problem = validateUser(user, { isCreate: false });
  if (problem) throw new ValidationError(problem);
  if (await isEmailTaken(pool, user.email, recordId)) throw new ValidationError('This email is already exist');

  // Only the profile columns are touched; password, role, status and the rest stay as they are.
  const request = bindProfileColumns(pool.request(), user).input('id', sql.BigInt, recordId);
  await request.query(`
    UPDATE users
    SET ${PROFILE_COLUMNS.map((c) => `${c} = @${c}`).join(', ')}, updated_at = GETDATE()
    WHERE id = @id
  `);

  return { record_id: String(recordId) };
}

function formatDate(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

function idString(value) {
  return value === null || value === undefined ? '' : String(value);
}

// Same shape as the Laravel GET /user: the profile plus the dropdown lists the form needs.
async function getUserProfile(pool, recordId) {
  const result = await pool
    .request()
    .input('id', sql.BigInt, recordId)
    .query(`
      SELECT id, user_status, user_role_type, FirstName, MiddleName, LastName, email, DOB, region_id, center_id,
             Address1, Apartment, City, State, Country, ZIP, PhoneHome, PhoneCell,
             personalWing, SchoolYear, Gender, group_id
      FROM users WHERE id = @id
    `);
  const u = result.recordset[0];
  if (!u) return null;

  return {
    record_id: String(u.id),
    role: Number(u.user_role_type),
    user_status: String(u.user_status) === '1' ? 'Active' : 'Inactive',
    ...(await getFormOptions(pool)),
    contact_information: {
      role_type: Number(u.user_role_type),
      user_permission_group: 0,
      f_name: u.FirstName || '',
      m_name: u.MiddleName || '',
      l_name: u.LastName || '',
      email: u.email || '',
      date_of_birth: formatDate(u.DOB),
      cell_phone: u.PhoneCell || '',
      home_phone: u.PhoneHome || '',
      home_address: u.Address1 || '',
      apartment: u.Apartment || '',
      city: u.City || '',
      state: u.State || '',
      country: u.Country || '',
      zip_code: u.ZIP || '',
      region_id: idString(u.region_id),
      center_id: idString(u.center_id),
    },
    satsang_information: {
      current_wing: idString(u.personalWing),
      school_year: idString(u.SchoolYear),
      gender: u.Gender || '',
      group: idString(u.group_id),
    },
  };
}

// Dropdown lists, keyed and shaped like Laravel's GET /user response.
// Unlike Laravel, these are not narrowed to the regions/centers the caller may manage.
async function getFormOptions(pool) {
  const query = (text) => pool.request().query(text).then((r) => r.recordset);
  const [region, center, wing, group, schoolYear, country, state, roleType] = await Promise.all([
    query('SELECT id, RegionName, RegionShortName FROM regions ORDER BY RegionName'),
    query('SELECT id, CenterName, CAST(RegionId AS NVARCHAR(20)) AS RegionId FROM centers ORDER BY CenterName'),
    query('SELECT id, wingName, gender FROM wing ORDER BY wingName'),
    query('SELECT id, group_name FROM [group] ORDER BY group_name'),
    query('SELECT id, school_display_name, school_value FROM school_year ORDER BY id'),
    query('SELECT id, country_name FROM country ORDER BY country_name'),
    query('SELECT id, name, CAST(country_id AS NVARCHAR(20)) AS country_id FROM statelist ORDER BY name'),
    query('SELECT id, name FROM role_type'),
  ]);

  const genders = [...new Set(wing.map((w) => clean(w.gender)).filter(Boolean))];

  return {
    region,
    center,
    wing,
    group,
    school_year: schoolYear,
    country,
    state,
    role_type: roleType,
    gender: genders.length ? genders : ['male', 'female'],
  };
}

module.exports = { ValidationError, createUser, updateUser, getUserProfile };
