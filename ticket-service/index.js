require('dotenv').config({ path: '../../.env' });
const fastify = require('fastify')({ logger: true });
const cors = require('@fastify/cors');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_KEY);

fastify.register(cors);

// ───── Response Helper ─────
const sendResponse = (reply, status, opCode, data) => {
    return reply.status(status).send({
        statusCode: status,
        intOpCode: opCode,
        data: data
    });
};

// ───── Health Check ─────
fastify.get('/health', async (request, reply) => sendResponse(reply, 200, 'SxTK200', 'Ticket Service OK'));

// ───── Get Group Tickets ─────
fastify.get('/group/:groupId', async (request, reply) => {
    // In a real app, we'd join with users to get names. 
    // For now, we return the rows and the frontend handles names or we do a lazy join.
    const { data: tickets, error } = await supabase.from('tickets')
        .select('*, assigned_to_user:assigned_to(full_name), created_by_user:created_by(full_name)')
        .eq('group_id', request.params.groupId);

    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);

    // Transform to match frontend expectations
    const result = tickets.map(t => ({
        ...t,
        assigned_to_name: t.assigned_to_user?.full_name,
        created_by_name: t.created_by_user?.full_name
    }));

    return sendResponse(reply, 200, 'SxTK200', result);
});

// ───── Get Ticket by ID ─────
fastify.get('/:id', async (request, reply) => {
    const { data: t, error } = await supabase.from('tickets')
        .select('*, assigned_to_user:assigned_to(full_name), created_by_user:created_by(full_name)')
        .eq('id', request.params.id)
        .single();
    if (error) return sendResponse(reply, 404, 'ExTK404', 'Ticket no encontrado');
    
    const result = {
        ...t,
        assigned_to_name: t.assigned_to_user?.full_name,
        created_by_name: t.created_by_user?.full_name
    };
    return sendResponse(reply, 200, 'SxTK200', result);
});

// ───── Create Ticket ─────
fastify.post('/', async (request, reply) => {
    const ticket = request.body;
    const { data, error } = await supabase.from('tickets').insert([{
        title: ticket.title,
        description: ticket.description,
        status: ticket.status,
        assigned_to: ticket.assignedToId || null,
        created_by: ticket.createdById,
        priority: ticket.priority,
        created_at: ticket.createdDate || new Date().toISOString(),
        due_date: ticket.dueDate,
        group_id: ticket.groupId
    }]).select('*').single();

    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);
    return sendResponse(reply, 201, 'SxTK201', data);
});

// ───── Update Ticket ─────
fastify.put('/:id', async (request, reply) => {
    const ticket = request.body;
    const { error } = await supabase.from('tickets').update({
        title: ticket.title,
        description: ticket.description,
        status: ticket.status,
        assigned_to: ticket.assignedToId || null,
        priority: ticket.priority,
        due_date: ticket.dueDate
    }).eq('id', request.params.id);

    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);
    return sendResponse(reply, 200, 'SxTK200', 'Ticket actualizado');
});

// ───── Update Status ─────
fastify.patch('/:id/status', async (request, reply) => {
    const { status } = request.body;

    const { error } = await supabase.from('tickets').update({ status }).eq('id', request.params.id);
    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);
    return sendResponse(reply, 200, 'SxTK200', 'Estado actualizado');
});

// ───── Add Comment ─────
fastify.post('/:id/comments', async (request, reply) => {
    const { userId, comment } = request.body;
    const { error } = await supabase.from('ticket_comments').insert([{
        ticket_id: request.params.id,
        user_id: userId,
        comment: comment.trim(),
        created_at: new Date().toISOString()
    }]);
    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);
    return sendResponse(reply, 201, 'SxTK201', 'Comentario agregado');
});

// ───── Get User Tickets ─────
fastify.get('/user/:userId', async (request, reply) => {
    const { data: tickets, error } = await supabase.from('tickets')
        .select('*, assigned_to_user:assigned_to(full_name), created_by_user:created_by(full_name)')
        .eq('assigned_to', request.params.userId);

    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);

    const result = tickets.map(t => ({
        ...t,
        assigned_to_name: t.assigned_to_user?.full_name,
        created_by_name: t.created_by_user?.full_name
    }));

    return sendResponse(reply, 200, 'SxTK200', result);
});

// ───── Delete Ticket ─────
fastify.delete('/:id', async (request, reply) => {
    const { error } = await supabase.from('tickets').delete().eq('id', request.params.id);
    if (error) return sendResponse(reply, 500, 'ExTK500', error.message);
    return sendResponse(reply, 200, 'SxTK200', 'Ticket eliminado');
});

// Global 404 standard
fastify.setNotFoundHandler((request, reply) => {
    sendResponse(reply, 404, 'ExTK404', `Ruta NO encontrada en Ticket Service: ${request.method} ${request.url}`);
});

const start = async () => {
    try {
        await fastify.listen({ port: 3003, host: '0.0.0.0' });
        console.log('Ticket Service running on port 3003');
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
};
start();
