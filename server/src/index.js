require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { login, logout } = require('./authService');
const { authMiddleware } = require('./authMiddleware');
const { getUserList } = require('./userListService');
const {
  ValidationError,
  createUser,
  updateUser,
  getUserProfile,
} = require('./userService');
const { getPool } = require('./db');

const app = express();
app.use(cors());
app.use(express.json());

app.post('/bkms-api/v2/auth/login', async (req, res) => {
  const { bkms_id, email_address, password, fcm_token } = req.body || {};

  if (!bkms_id || !email_address || !password) {
    return res.status(422).json({ status: false, message: 'bkms_id, email_address and password are required' });
  }

  try {
    const result = await login({
      bkmsId: bkms_id,
      email: email_address,
      password,
      fcmToken: fcm_token,
    });

    if (!result.ok) {
      return res.status(400).json({ status: false, message: result.message });
    }

    return res.json({ status: true, message: 'Login Successfully', data: result.data });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ status: false, message: 'Something went wrong' });
  }
});

app.post('/bkms-api/v2/auth/logout', authMiddleware, async (req, res) => {
  try {
    await logout(req.userId);
    return res.json({ status: true, message: 'Logout Successfully', data: '' });
  } catch (err) {
    console.error('Logout error:', err);
    return res.status(500).json({ status: false, message: 'Something went wrong' });
  }
});

app.get('/bkms-api/v2/user-list', authMiddleware, async (req, res) => {
  try {
    const pool = await getPool();
    const { totalRecords, records } = await getUserList(pool, req.query);
    return res.json({ status: true, message: 'Record Data', data: { total_records: totalRecords, records } });
  } catch (err) {
    console.error('User list error:', err);
    return res.status(500).json({ status: false, message: 'Something went wrong' });
  }
});

// Validation problems become 422 with the message; anything else is a 500.
function sendUserError(res, err, label) {
  if (err instanceof ValidationError) {
    return res.status(422).json({ status: false, message: err.message });
  }
  console.error(`${label} error:`, err);
  return res.status(500).json({ status: false, message: 'Something went wrong' });
}

// Returns the user's profile and the add/edit form's dropdown lists (same shape as Laravel).
// To add a user, the app calls this with its own id and uses only the lists.
app.get('/bkms-api/v2/user', authMiddleware, async (req, res) => {
  const recordId = Number(req.query.record_id);
  if (!Number.isInteger(recordId) || recordId <= 0) {
    return res.status(422).json({ status: false, message: 'record_id is required' });
  }
  try {
    const pool = await getPool();
    const data = await getUserProfile(pool, recordId);
    if (!data) return res.status(404).json({ status: false, message: 'User not found' });
    return res.json({ status: true, message: 'User Detail', data });
  } catch (err) {
    return sendUserError(res, err, 'User profile');
  }
});

app.post('/bkms-api/v2/user', authMiddleware, async (req, res) => {
  try {
    const pool = await getPool();
    const data = await createUser(pool, req.body);
    return res.status(201).json({ status: true, message: 'User created successfully', data });
  } catch (err) {
    return sendUserError(res, err, 'Add user');
  }
});

app.put('/bkms-api/v2/user', authMiddleware, async (req, res) => {
  try {
    const pool = await getPool();
    const data = await updateUser(pool, req.body);
    if (!data) return res.status(404).json({ status: false, message: 'User not found' });
    return res.json({ status: true, message: 'User updated successfully', data });
  } catch (err) {
    return sendUserError(res, err, 'Update user');
  }
});

const port = process.env.PORT || 4000;
app.listen(port, () => {
  console.log(`Auth server listening on http://127.0.0.1:${port}`);
});
