require('dotenv').config({ path: '../../.env' });
const fastify = require('fastify')({ logger: true });
const cors = require('@fastify/cors');
const jwt = require('@fastify/jwt');
const replyFrom = require('@fastify/reply-from');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_KEY);
const JWT_SECRET = process.env.JWT_SECRET || 'erp-super-secret-key';

fastify.register(cors);
fastify.register(jwt, { secret: JWT_SECRET });

// ───── Microservices URLs ─────
const SERVICES = {
    USER: 'http://localhost:3001',
    GROUP: 'http://localhost:3002',
    TICKET: 'http://localhost:3003'
};

fastify.register(replyFrom);

// ───── Auth Middleware ─────
fastify.decorate('authenticate', async (request, reply) => {
    try {
        await request.jwtVerify();
    } catch (err) {
        reply.status(401).send({ 
            statusCode: 401, 
            intOpCode: 'ExGW401', 
            data: 'Token inválido o expirado' 
        });
    }
});

// ───── Permissions Check ─────
const checkPermission = async (userId, permission, groupId = null) => {
    try {
        // 1. Check for Super Admin/Global Permission
        const { data: globalPerms } = await supabase
            .from('user_permissions')
            .select('permissions:permission_id(name)')
            .eq('user_id', userId)
            .is('group_id', null);

        const hasGlobal = globalPerms?.some(p => 
            p.permissions?.name === 'users:manage' || 
            p.permissions?.name === 'groups:manage' || 
            p.permissions?.name === permission
        );
        
        if (hasGlobal) {
            console.log(`[ACL] User ${userId} granted via GLOBAL/ADMIN permission: ${permission}`);
            return true;
        }

        // 2. Check for Group-specific Permission
        if (groupId) {
            const { data: groupPerms } = await supabase
                .from('user_permissions')
                .select('permissions:permission_id(name)')
                .eq('user_id', userId)
                .eq('group_id', groupId);

            const hasGroup = groupPerms?.some(p => p.permissions?.name === permission);
            if (hasGroup) {
                console.log(`[ACL] User ${userId} granted via GROUP ${groupId} permission: ${permission}`);
                return true;
            }
        }

        console.log(`[ACL] User ${userId} DENIED for ${permission} (Group: ${groupId})`);
        return false;
    } catch (err) {
        console.error('[ACL] Error in checkPermission:', err);
        return false;
    }
};

// ───── Response Helper (for Gateway generated errors) ─────
const gatewayError = (reply, status, opCode, message) => {
    return reply.status(status).send({
        statusCode: status,
        intOpCode: opCode,
        data: message
    });
};

// ───── PUBLIC ROUTES ─────
fastify.post('/auth/login', (request, reply) => {
    reply.from(`${SERVICES.USER}/login`);
});
fastify.post('/auth/register', (request, reply) => {
    reply.from(`${SERVICES.USER}/register`);
});

// ───── PROTECTED ROUTES ─────

// User Proxy
fastify.put('/users/profile/:id', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.USER}/profile/${request.params.id}`);
});

fastify.put('/users/password/:id', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.USER}/password/${request.params.id}`);
});

fastify.put('/users/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'users:manage');
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No autorizado');
    return reply.from(`${SERVICES.USER}/${request.params.id}`);
});

fastify.post('/users', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'users:manage');
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No autorizado');
    return reply.from(`${SERVICES.USER}/`);
});

fastify.get('/users', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'users:manage');
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No tienes permiso para administrar usuarios');
    return reply.from(`${SERVICES.USER}/`);
});

fastify.get('/users/permissions', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'users:manage');
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No autorizado');
    return reply.from(`${SERVICES.USER}/permissions`);
});

// Groups Proxy
fastify.get('/groups', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.GROUP}/`);
});

fastify.get('/groups/:id', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.GROUP}/${request.params.id}`);
});

fastify.get('/groups/user/:userId', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.GROUP}/user/${request.params.userId}`);
});

fastify.post('/groups', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'group:add');
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No tienes permiso para crear grupos');
    return reply.from(`${SERVICES.GROUP}/`);
});

fastify.put('/groups/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'group:edit', request.params.id);
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No tienes permiso para editar este grupo');
    return reply.from(`${SERVICES.GROUP}/${request.params.id}`);
});

fastify.delete('/groups/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'group:delete', request.params.id);
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No tienes permiso para eliminar este grupo');
    return reply.from(`${SERVICES.GROUP}/${request.params.id}`);
});

fastify.get('/groups/:id/members', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.GROUP}/${request.params.id}/members`);
});

// Tickets Proxy
fastify.get('/tickets/group/:groupId', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const authorized = await checkPermission(request.user.userId, 'tickets:view', request.params.groupId);
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No perteneces a este grupo o no tienes acceso');
    return reply.from(`${SERVICES.TICKET}/group/${request.params.groupId}`);
});

fastify.get('/tickets/user/:userId', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.TICKET}/user/${request.params.userId}`);
});

fastify.get('/tickets/:id', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.TICKET}/${request.params.id}`);
});

fastify.post('/tickets', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const { groupId } = request.body;
    const authorized = await checkPermission(request.user.userId, 'tickets:add', groupId);
    if (!authorized) return gatewayError(reply, 403, 'ExGW403', 'No puedes crear tickets en este grupo');
    return reply.from(`${SERVICES.TICKET}/`);
});

fastify.put('/tickets/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    // Basic check: in a real app, check if user is in the group of the ticket
    return reply.from(`${SERVICES.TICKET}/${request.params.id}`);
});

fastify.patch('/tickets/:id/status', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const { groupId, userId } = request.body;
    const reqUserId = userId || request.user.userId;

    // 1. Admins can move any ticket
    const isAdmin = await checkPermission(reqUserId, 'users:manage') || await checkPermission(reqUserId, 'groups:manage');
    if (isAdmin) {
        return reply.from(`${SERVICES.TICKET}/${request.params.id}/status`);
    }

    // 2. Check tickets:move permission
    const canMove = await checkPermission(reqUserId, 'tickets:move', groupId);
    if (!canMove) {
        return gatewayError(reply, 403, 'ExGW403', 'No tienes permiso para mover tickets');
    }

    // 3. Non-admin with tickets:move: can only move own tickets
    // Fetch the ticket to check ownership
    try {
        const resp = await fetch(`${SERVICES.TICKET}/${request.params.id}`);
        const ticketData = await resp.json();
        if (ticketData.data && ticketData.data.assigned_to !== reqUserId) {
            return gatewayError(reply, 403, 'ExGW403', 'Solo puedes mover tickets asignados a ti');
        }
    } catch (err) {
        console.error('[Gateway] Error fetching ticket for ownership check:', err);
    }

    return reply.from(`${SERVICES.TICKET}/${request.params.id}/status`);
});

fastify.post('/tickets/:id/comments', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.TICKET}/${request.params.id}/comments`);
});

fastify.delete('/tickets/:id', { preHandler: [fastify.authenticate] }, (request, reply) => {
    reply.from(`${SERVICES.TICKET}/${request.params.id}`);
});

// Fallback error standard
fastify.setErrorHandler((error, request, reply) => {
    gatewayError(reply, error.statusCode || 500, 'ExGW500', error.message);
});

// Global 404 standard
fastify.setNotFoundHandler((request, reply) => {
    gatewayError(reply, 404, 'ExGW404', `Ruta NO encontrada en el Gateway: ${request.method} ${request.url}`);
});

const start = async () => {
    try {
        await fastify.listen({ port: 3000, host: '0.0.0.0' });
        console.log('API Gateway running on port 3000');
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
};
start();
