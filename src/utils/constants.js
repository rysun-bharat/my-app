const API_BASE_URL = 'http://127.0.0.1:8001/bkms-api/v2'

export const LOGIN_URL = `${API_BASE_URL}/auth/login`
export const LOGOUT_URL = `${API_BASE_URL}/auth/logout`
export const USERLIST_URL = `${API_BASE_URL}/user-list`
// GET  ?record_id=…  → the user's profile plus the dropdown lists (region, center, wing, …)
// POST              → add a user
// PUT               → update a user (record_id in the body)
export const USER_URL = `${API_BASE_URL}/user`
