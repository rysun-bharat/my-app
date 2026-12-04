import { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import {
    Alert,
    Box,
    Button,
    CircularProgress,
    MenuItem,
    Paper,
    TextField,
    Typography,
} from "@mui/material";
import { USER_URL } from "../../utils/constants";
import { authFetch } from "../../utils/apiClient";

// Fields shown on the form, grouped by the section of the API payload they belong to.
const CONTACT_KEYS = [
    "f_name", "m_name", "l_name", "email", "date_of_birth", "cell_phone", "home_phone",
    "home_address", "apartment", "city", "state", "country", "zip_code", "region_id", "center_id",
];
const SATSANG_KEYS = ["current_wing", "school_year", "gender", "group"];

const EMPTY_FORM = Object.fromEntries([...CONTACT_KEYS, ...SATSANG_KEYS, "password"].map((k) => [k, ""]));

// Sections the API reads even though this form doesn't show them. Adding sends them empty;
// editing sends back what the profile already holds, so saving never wipes them.
const HIDDEN_SECTIONS = {
    social_media_information: ["facebook_id", "twitter_id", "instagram_id", "snapchat_id", "linkedin_id"],
    family_contact_information: [
        "father_first_name", "father_last_name", "father_cellphone", "father_email",
        "mother_first_name", "mother_last_name", "mother_cellphone", "mother_email",
    ],
    emergency_contact_information: [
        "emergency_contact1_name", "emergency_contact1_pri_phone", "emergency_contact1_sec_phone", "emergency_contact1_email",
        "emergency_contact2_name", "emergency_contact2_pri_phone", "emergency_contact2_sec_phone", "emergency_contact2_email",
    ],
    medical_information: ["allergies", "medication_taken", "medical_conditions", "special_medical_instructions", "notes"],
};

const NEW_USER_ROLE_TYPE = 5; // the API stores every new user with role type 5

const REQUIRED_LABELS = {
    f_name: "First name",
    l_name: "Last name",
    date_of_birth: "Date of birth",
    gender: "Gender",
    region_id: "Region",
    center_id: "Center",
    current_wing: "Wing",
    school_year: "School year",
    group: "Group",
};
// The update API also insists on these two.
const EDIT_ONLY_REQUIRED = { email: "Email", home_address: "Address" };

const EMPTY_OPTIONS = {
    regions: [], centers: [], wings: [], groups: [], schoolYears: [], genders: [],
    countries: [], states: [], roleTypes: [],
};

const toText = (value) => (value === null || value === undefined ? "" : String(value));
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Copies a profile section, turning nulls into "" and making sure every expected key exists.
// (An empty section can come back as [] or null instead of an object.)
function fillSection(keys, source) {
    const values = isPlainObject(source) ? source : {};
    const section = Object.fromEntries(keys.map((k) => [k, ""]));
    Object.entries(values).forEach(([k, v]) => {
        section[k] = v ?? "";
    });
    return section;
}

// GET /user answers with the dropdown lists next to the profile.
function readOptions(data) {
    const list = (value) => (Array.isArray(value) ? value : []);
    return {
        regions: list(data.region).map((r) => ({ id: toText(r.id), label: r.RegionName })),
        centers: list(data.center).map((c) => ({ id: toText(c.id), label: c.CenterName, regionId: toText(c.RegionId) })),
        wings: list(data.wing).map((w) => ({ id: toText(w.id), label: w.wingName })),
        groups: list(data.group).map((g) => ({ id: toText(g.id), label: g.group_name })),
        schoolYears: list(data.school_year).map((s) => ({ id: toText(s.id), label: s.school_display_name })),
        genders: list(data.gender).map(toText).filter(Boolean),
        countries: list(data.country).map((c) => ({ id: toText(c.id), label: c.country_name })),
        states: list(data.state).map((s) => ({ id: toText(s.id), label: s.name, countryId: toText(s.country_id) })),
        roleTypes: list(data.role_type),
    };
}

function profileToForm(profile) {
    const contact = profile.contact_information || {};
    const satsang = profile.satsang_information || {};
    const form = { ...EMPTY_FORM };
    CONTACT_KEYS.forEach((k) => (form[k] = toText(contact[k])));
    SATSANG_KEYS.forEach((k) => (form[k] = toText(satsang[k])));
    return form;
}

function pick(form, keys) {
    return Object.fromEntries(keys.map((k) => [k, form[k]]));
}

function buildPayload({ form, profile, options, recordId, session }) {
    const base = {
        login_user_type: toText(session.userType),
        login_parent_type: toText(session.parentType),
        bkms_id: session.bkmsId,
    };
    // The API checks wing rules (Bal/Kishore…) by wing *name*.
    const wingName = options.wings.find((w) => w.id === form.current_wing)?.label ?? "";

    if (!recordId) {
        return {
            ...base,
            user_role_type: NEW_USER_ROLE_TYPE,
            contact_information: { ...pick(form, CONTACT_KEYS), password: form.password },
            satsang_information: { ...pick(form, SATSANG_KEYS), user_personal_wing: wingName },
            ...Object.fromEntries(
                Object.entries(HIDDEN_SECTIONS).map(([section, keys]) => [section, fillSection(keys, null)])
            ),
        };
    }

    // The update API rewrites every column, so start from the full loaded profile and
    // lay the edited fields on top; anything the form doesn't show is sent back unchanged.
    const contact = profile.contact_information || {};
    const satsang = profile.satsang_information || {};
    const roleTypeName =
        options.roleTypes.find((r) => toText(r.id) === toText(contact.role_type))?.name ?? "";
    const permissionGroup = Number(contact.user_permission_group) > 0 ? contact.user_permission_group : [];

    return {
        ...base,
        record_id: recordId,
        contact_information: {
            ...contact,
            ...pick(form, CONTACT_KEYS),
            role_type: roleTypeName, // looked up by name on save
            user_permission_group: permissionGroup,
        },
        satsang_information: {
            ...satsang,
            ...pick(form, SATSANG_KEYS),
            user_personal_wing: wingName,
            // The profile gives the size's name in t_shirt_size, but the save expects its id.
            t_shirt_size: toText(satsang.t_shirt_size_id),
        },
        ...Object.fromEntries(
            Object.entries(HIDDEN_SECTIONS).map(([section, keys]) => [section, fillSection(keys, profile[section])])
        ),
    };
}

// Turns typed digits into the (123) 456-7890 format the API expects.
function formatPhone(value) {
    const digits = value.replace(/\D/g, "").slice(0, 10);
    if (digits.length <= 3) return digits.length ? `(${digits}` : "";
    if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

async function readJson(response) {
    return response.json().catch(() => ({}));
}

const UserFormPage = () => {
    const { id } = useParams(); // present on /users/:id/edit, absent on /users/new
    const isEdit = Boolean(id);
    const navigate = useNavigate();

    const userType = useSelector((state) => state.auth.userType);
    const parentType = useSelector((state) => state.auth.parentType);
    const bkmsId = useSelector((state) => state.auth.bkmsId);

    const [form, setForm] = useState(EMPTY_FORM);
    const [profile, setProfile] = useState(null);
    const [options, setOptions] = useState(EMPTY_OPTIONS);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);

    // Sessions saved before bkms_id was stored don't have it; a fresh login fixes that.
    const sessionMissingId = !bkmsId;

    useEffect(() => {
        if (sessionMissingId) return undefined;
        let ignore = false;

        const load = async () => {
            try {
                // Adding: ask for our own profile, only to get the dropdown lists.
                // Editing: ask for the user being edited (profile + lists).
                const params = new URLSearchParams({
                    login_user_type: toText(userType),
                    login_parent_type: toText(parentType),
                    bkms_id: bkmsId,
                    record_id: id || bkmsId,
                });
                const response = await authFetch(`${USER_URL}?${params.toString()}`);
                if (response.status === 401) return;

                const data = await readJson(response);
                if (!response.ok || data?.status === false || !data?.data) {
                    throw new Error(data?.message || "Failed to load user details");
                }

                if (!ignore) {
                    setOptions(readOptions(data.data));
                    if (isEdit) {
                        setProfile(data.data);
                        setForm(profileToForm(data.data));
                    }
                }
            } catch (err) {
                if (!ignore) setError(err.message);
            } finally {
                if (!ignore) setLoading(false);
            }
        };

        load();
        return () => {
            ignore = true;
        };
    }, [id, isEdit, bkmsId, userType, parentType, sessionMissingId]);

    const handleChange = (event) => {
        const { name, value } = event.target;
        setForm((prev) => {
            const next = { ...prev, [name]: value };
            if (name === "cell_phone" || name === "home_phone") next[name] = formatPhone(value);
            // A new region or country invalidates the center or state picked for the old one.
            if (name === "region_id") next.center_id = "";
            if (name === "country") next.state = "";
            return next;
        });
    };

    const requiredLabels = isEdit ? { ...REQUIRED_LABELS, ...EDIT_ONLY_REQUIRED } : REQUIRED_LABELS;

    const handleSubmit = async (event) => {
        event.preventDefault();
        setError(null);

        const missing = Object.keys(requiredLabels).find((key) => !form[key].trim());
        if (missing) {
            setError(`${requiredLabels[missing]} is required`);
            return;
        }
        if (!isEdit && !form.password) {
            setError("Password is required");
            return;
        }

        setSaving(true);
        try {
            const payload = buildPayload({
                form,
                profile,
                options,
                recordId: id,
                session: { userType, parentType, bkmsId },
            });
            const response = await authFetch(USER_URL, {
                method: isEdit ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            if (response.status === 401) return;

            const data = await readJson(response);
            if (!response.ok || data?.status === false) {
                setError(data?.message || "Failed to save user");
                return;
            }

            navigate("/dashboard/users", {
                state: { message: data?.message || (isEdit ? "User updated" : "User created") },
            });
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    };

    // Keep the saved center/state selectable even if it isn't under the chosen region/country,
    // so editing an older record never shows an empty dropdown.
    const centers = options.centers.filter(
        (c) => !form.region_id || c.regionId === form.region_id || c.id === form.center_id
    );
    const states = options.states.filter(
        (s) => !form.country || s.countryId === form.country || s.id === form.state
    );
    const genders = form.gender && !options.genders.includes(form.gender)
        ? [...options.genders, form.gender]
        : options.genders;

    const textField = (name, label, props = {}) => (
        <TextField
            name={name}
            label={label}
            value={form[name]}
            onChange={handleChange}
            required={Boolean(requiredLabels[name])}
            fullWidth
            size="small"
            {...props}
        />
    );

    const selectField = (name, label, items) =>
        textField(name, label, {
            select: true,
            children: items.map((item) => {
                const value = typeof item === "string" ? item : item.id;
                return (
                    <MenuItem key={value} value={value}>
                        {typeof item === "string" ? item : item.label}
                    </MenuItem>
                );
            }),
        });

    const section = (title, children) => (
        <Box sx={{ mb: 3 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
                {title}
            </Typography>
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", md: "1fr 1fr 1fr" },
                    gap: 2,
                }}
            >
                {children}
            </Box>
        </Box>
    );

    if (sessionMissingId) {
        return (
            <Box sx={{ p: 3 }}>
                <Alert severity="warning">
                    Your session is missing your BKMS ID. Please log out and log in again to add or edit users.
                </Alert>
            </Box>
        );
    }

    if (loading) {
        return (
            <Box sx={{ p: 3, display: "flex", justifyContent: "center" }}>
                <CircularProgress />
            </Box>
        );
    }

    return (
        <Box sx={{ p: 3 }}>
            <Typography variant="h5" sx={{ mb: 2 }}>
                {isEdit ? `Edit User #${id}` : "Add User"}
            </Typography>

            {error && (
                <Alert severity="error" sx={{ mb: 2 }}>
                    {error}
                </Alert>
            )}

            <Paper
                component="form"
                onSubmit={handleSubmit}
                noValidate
                elevation={0}
                sx={{ p: 3, border: (theme) => `1px solid ${theme.palette.divider}` }}
            >
                {section("Personal details", <>
                    {textField("f_name", "First Name")}
                    {textField("m_name", "Middle Name")}
                    {textField("l_name", "Last Name")}
                    {textField("date_of_birth", "Date of Birth", {
                        type: "date",
                        slotProps: { inputLabel: { shrink: true } },
                    })}
                    {selectField("gender", "Gender", genders)}
                    {textField("email", "Email", { type: "email" })}
                    {!isEdit && textField("password", "Password", { type: "password", required: true })}
                </>)}

                {section("Contact", <>
                    {textField("cell_phone", "Cell Phone", { placeholder: "(123) 456-7890" })}
                    {textField("home_phone", "Home Phone", { placeholder: "(123) 456-7890" })}
                    {textField("home_address", "Address")}
                    {textField("apartment", "Apartment")}
                    {textField("city", "City")}
                    {selectField("country", "Country", options.countries)}
                    {selectField("state", "State", states)}
                    {textField("zip_code", "ZIP Code")}
                </>)}

                {section("Satsang details", <>
                    {selectField("region_id", "Region", options.regions)}
                    {selectField("center_id", "Center", centers)}
                    {selectField("current_wing", "Wing", options.wings)}
                    {selectField("group", "Group", options.groups)}
                    {selectField("school_year", "School Year", options.schoolYears)}
                </>)}

                <Box sx={{ display: "flex", gap: 2, justifyContent: "flex-end" }}>
                    <Button component={RouterLink} to="/dashboard/users" disabled={saving}>
                        Cancel
                    </Button>
                    <Button type="submit" variant="contained" disabled={saving}>
                        {saving ? "Saving..." : isEdit ? "Save Changes" : "Create User"}
                    </Button>
                </Box>
            </Paper>
        </Box>
    );
};

export default UserFormPage;
