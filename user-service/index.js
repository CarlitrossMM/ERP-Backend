require('dotenv').config({ path: '../../.env' });
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json());

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_KEY);
const JWT_SECRET = process.env.JWT_SECRET || 'erp-super-secret-key';

// ───── Response Helper ─────
const sendResponse = (res, status, opCode, data) => {
    return res.status(status).json({
        statusCode: status,
        intOpCode: opCode,
        data: data
    });
};

// ───── Health Check ─────
app.get('/health', (req, res) => sendResponse(res, 200, 'SxUS200', 'User Service OK'));

// ───── Login ─────
app.post('/login', async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) return sendResponse(res, 400, 'ExUS400', 'Email y contraseña requeridos');

    const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('email', email)
        .eq('password', password)
        .single();

    if (error || !data) return sendResponse(res, 401, 'ExUS401', 'Credenciales incorrectas');

    // Cargar permisos directamente para evitar fallos en el RPC
    const { data: permsData } = await supabase
        .from('user_permissions')
        .select('permissions:permission_id(name)')
        .eq('user_id', data.id);
    
    const perms = (permsData || []).map(p => p.permissions?.name).filter(Boolean);

    // Cargar grupos
    const { data: groupsData } = await supabase.from('user_groups').select('group_id, groups(name, description)').eq('user_id', data.id);
    
    const groups = (groupsData || []).map(g => ({ id: g.group_id, ...g.groups }));

    const user = {
        id: data.id, 
        username: data.username, 
        email: data.email, 
        full_name: data.full_name,
        permissions: perms, 
        groups
    };

    const token = jwt.sign({ 
        userId: user.id, 
        email: user.email, 
        fullName: user.full_name 
    }, JWT_SECRET, { expiresIn: '8h' });

    sendResponse(res, 200, 'SxUS200', { user, token });
});

// ───── Register ─────
app.post('/register', async (req, res) => {
    const { username, email, password, full_name, address, phone, birth_date } = req.body;
    const { error } = await supabase.from('users').insert([{
        username, email, password, full_name, address, phone, birth_date
    }]);

    if (error) {
        if (error.code === '23505') return sendResponse(res, 400, 'ExUS400', 'El email o username ya existe');
        return sendResponse(res, 500, 'ExUS500', error.message);
    }
    sendResponse(res, 201, 'SxUS201', 'Usuario registrado');
});

// ───── Profile Update ─────
app.put('/profile/:id', async (req, res) => {
    const { full_name, address, phone } = req.body;
    const { error } = await supabase.from('users')
        .update({ full_name, address, phone })
        .eq('id', req.params.id);

    if (error) return sendResponse(res, 500, 'ExUS500', error.message);
    sendResponse(res, 200, 'SxUS200', 'Perfil actualizado');
});

// ───── Change Password ─────
app.put('/password/:id', async (req, res) => {
    const { password } = req.body;
    if (!password) return sendResponse(res, 400, 'ExUS400', 'Nueva contraseña requerida');

    const { error } = await supabase.from('users')
        .update({ password })
        .eq('id', req.params.id);

    if (error) return sendResponse(res, 500, 'ExUS500', error.message);
    sendResponse(res, 200, 'SxUS200', 'Contraseña actualizada');
});

// ───── Get All Users (Admin) ─────
app.get('/', async (req, res) => {
    // Obtenemos usuarios y enriquecemos con permisos y grupos
    const { data: users, error } = await supabase.from('users').select('*');
    if (error) return sendResponse(res, 500, 'ExUS500', error.message);

    const enrichedUsers = await Promise.all(users.map(async (u) => {
        const { data: perms } = await supabase
            .from('user_permissions')
            .select('permissions:permission_id(name)')
            .eq('user_id', u.id);
        
        const { data: groupsData } = await supabase
            .from('user_groups')
            .select('group_id, groups:group_id(name, description)')
            .eq('user_id', u.id);

        return {
            ...u,
            permissions: (perms || []).map(p => p.permissions?.name).filter(Boolean),
            groups: (groupsData || []).map(g => ({ id: g.group_id, name: g.groups?.name, description: g.groups?.description }))
        };
    }));

    sendResponse(res, 200, 'SxUS200', enrichedUsers);
});

// ───── Full Admin Update (Permissions & Groups) ─────
app.put('/:id', async (req, res) => {
    const { id } = req.params;
    const { username, full_name, email, permissions, groupIds } = req.body;

    // 1. Update basic info
    const { error: userErr } = await supabase.from('users').update({ username, full_name, email }).eq('id', id);
    if (userErr) return sendResponse(res, 500, 'ExUS500', userErr.message);

    // 2. Sync Permissions (Delete and Insert)
    const { error: delPermErr } = await supabase.from('user_permissions').delete().eq('user_id', id);
    if (delPermErr) return sendResponse(res, 500, 'ExUS500', delPermErr.message);

    if (permissions && permissions.length > 0) {
        // Obtenemos los IDs de los nombres de los permisos
        const { data: permRecords } = await supabase.from('permissions').select('id, name').in('name', permissions);
        if (permRecords) {
            // Get user's group memberships to assign group-scoped permissions
            const userGroupIds = groupIds || [];
            const newPerms = [];
            for (const p of permRecords) {
                // Global permission (no group scope)
                newPerms.push({ user_id: id, permission_id: p.id, group_id: null });
                // Also add permission for each group the user belongs to
                for (const gid of userGroupIds) {
                    newPerms.push({ user_id: id, permission_id: p.id, group_id: gid });
                }
            }
            await supabase.from('user_permissions').insert(newPerms);
        }
    }

    // 3. Sync Group Membership (Delete and Insert)
    const { error: delGrpErr } = await supabase.from('user_groups').delete().eq('user_id', id);
    if (delGrpErr) return sendResponse(res, 500, 'ExUS500', delGrpErr.message);

    if (groupIds && groupIds.length > 0) {
        const newGroups = groupIds.map(gid => ({ user_id: id, group_id: gid }));
        await supabase.from('user_groups').insert(newGroups);
    }

    sendResponse(res, 200, 'SxUS200', 'Usuario actualizado correctamente');
});

// ───── Full Admin Creation (Permissions & Groups) ─────
app.post('/', async (req, res) => {
    const { username, full_name, email, password, permissions, groupIds } = req.body;

    // 1. Create User
    const { data: newUser, error: userErr } = await supabase.from('users').insert([{
        username, full_name, email, password
    }]).select().single();

    if (userErr) return sendResponse(res, 500, 'ExUS500', userErr.message);
    const userId = newUser.id;

    // 2. Assign Permissions
    if (permissions && permissions.length > 0) {
        const { data: permRecords } = await supabase.from('permissions').select('id, name').in('name', permissions);
        if (permRecords) {
            const userGroupIds = groupIds || [];
            const newPerms = [];
            for (const p of permRecords) {
                newPerms.push({ user_id: userId, permission_id: p.id, group_id: null });
                for (const gid of userGroupIds) {
                    newPerms.push({ user_id: userId, permission_id: p.id, group_id: gid });
                }
            }
            await supabase.from('user_permissions').insert(newPerms);
        }
    }

    // 3. Assign Groups
    if (groupIds && groupIds.length > 0) {
        const newGroups = groupIds.map(gid => ({ user_id: userId, group_id: gid }));
        await supabase.from('user_groups').insert(newGroups);
    }

    sendResponse(res, 201, 'SxUS201', 'Usuario creado correctamente');
});

// ───── Get All System Permissions ─────
app.get('/permissions', async (req, res) => {
    const { data, error } = await supabase.from('permissions').select('*');
    if (error) return sendResponse(res, 500, 'ExUS500', error.message);
    sendResponse(res, 200, 'SxUS200', data);
});

// ───── 404 Handler ─────
app.use((req, res) => {
    sendResponse(res, 404, 'ExUS404', `Ruta NO encontrada en User Service: ${req.method} ${req.url}`);
});

const PORT = 3001;
app.listen(PORT, () => console.log(`User Service running on port ${PORT}`));
