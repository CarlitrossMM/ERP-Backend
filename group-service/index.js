require('dotenv').config({ path: '../../.env' });
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json());

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_KEY);

// ───── Response Helper ─────
const sendResponse = (res, status, opCode, data) => {
    return res.status(status).json({
        statusCode: status,
        intOpCode: opCode,
        data: data
    });
};

// ───── Health Check ─────
app.get('/health', (req, res) => sendResponse(res, 200, 'SxGR200', 'Group Service OK'));

// ───── Get All Groups ─────
app.get('/', async (req, res) => {
    const { data, error } = await supabase.from('groups').select('*');
    if (error) return sendResponse(res, 500, 'ExGR500', error.message);
    sendResponse(res, 200, 'SxGR200', data);
});

// ───── Get Group by ID ─────
app.get('/:id', async (req, res) => {
    const { data, error } = await supabase.from('groups').select('*').eq('id', req.params.id).single();
    if (error) return sendResponse(res, 404, 'ExGR404', 'Grupo no encontrado');
    sendResponse(res, 200, 'SxGR200', data);
});

// ───── Get User Groups ─────
app.get('/user/:userId', async (req, res) => {
    const { data, error } = await supabase.from('user_groups')
        .select('groups:group_id(id, name, description)')
        .eq('user_id', req.params.userId);
    if (error) return sendResponse(res, 500, 'ExGR500', error.message);
    const groups = (data || []).map(r => r.groups).filter(Boolean);
    sendResponse(res, 200, 'SxGR200', groups);
});

// ───── Create Group ─────
app.post('/', async (req, res) => {
    const { name, description } = req.body;
    const { data, error } = await supabase.from('groups')
        .insert([{ name, description }])
        .select('*').single();
    if (error) return sendResponse(res, 500, 'ExGR500', error.message);
    sendResponse(res, 201, 'SxGR201', data);
});

// ───── Update Group ─────
app.put('/:id', async (req, res) => {
    const { name, description } = req.body;
    const { error } = await supabase.from('groups')
        .update({ name, description })
        .eq('id', req.params.id);
    if (error) return sendResponse(res, 500, 'ExGR500', error.message);
    sendResponse(res, 200, 'SxGR200', 'Grupo actualizado');
});

// ───── Delete Group ─────
app.delete('/:id', async (req, res) => {
    const { error } = await supabase.from('groups').delete().eq('id', req.params.id);
    if (error) return sendResponse(res, 500, 'ExGR500', error.message);
    sendResponse(res, 200, 'SxGR200', 'Grupo eliminado');
});

// ───── Get Group Members ─────
app.get('/:id/members', async (req, res) => {
    const { data, error } = await supabase.from('user_groups')
        .select('users:user_id(id, username, full_name, email)')
        .eq('group_id', req.params.id);
    if (error) return sendResponse(res, 500, 'ExGR500', error.message);
    const members = (data || []).map(r => r.users).filter(Boolean);
    sendResponse(res, 200, 'SxGR200', members);
});

// ───── 404 Handler ─────
app.use((req, res) => {
    sendResponse(res, 404, 'ExGR404', `Ruta NO encontrada en Group Service: ${req.method} ${req.url}`);
});

const PORT = 3002;
app.listen(PORT, () => console.log(`Group Service running on port ${PORT}`));
