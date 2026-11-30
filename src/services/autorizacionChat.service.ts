// Jos 2026-11-30 (Asana #1220488881277680) — chat de autorización DG/DCM.
import api from '../lib/api';

export interface AutorizacionChatMessage {
  id: number;
  idquote: string;
  solicitud_id: number | null;
  usuario_id: number;
  usuario_nombre: string;
  es_sistema: boolean;
  mensaje: string | null;
  archivo_url: string | null;
  archivo_nombre: string | null;
  archivo_tipo: string | null;
  created_at: string;
}

export interface AutorizacionChatResponse {
  mensajes: AutorizacionChatMessage[];
  congelado: boolean;
}

export const autorizacionChatService = {
  getChat: async (idquote: string): Promise<AutorizacionChatResponse> => {
    const response = await api.get(`/notificaciones/autorizacion/${idquote}/chat`);
    return response.data.data;
  },

  createMessage: async (
    idquote: string,
    data: { mensaje?: string; archivo_url?: string; archivo_nombre?: string; archivo_tipo?: string },
  ): Promise<AutorizacionChatMessage> => {
    const response = await api.post(`/notificaciones/autorizacion/${idquote}/chat`, data);
    return response.data.data;
  },

  markRead: async (idquote: string, ultimoMensajeId: number): Promise<void> => {
    await api.post(`/notificaciones/autorizacion/${idquote}/chat/read`, { ultimo_mensaje_id: ultimoMensajeId });
  },

  getUnreadCount: async (): Promise<{ total: number; porIdquote: Record<string, number> }> => {
    const response = await api.get('/notificaciones/autorizacion/chat/unread-count');
    return response.data.data;
  },
};
