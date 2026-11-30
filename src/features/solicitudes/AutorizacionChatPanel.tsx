// Jos 2026-11-30 (Asana #1220488881277680) — Chat ida y vuelta DG/DCM ↔ asesor
// de una autorización. Patrón calcado de TicketsPage > ChatModal.
//
// Embebible: no es un modal propio, se inserta en el modal del DG (donde
// resuelve) y en la tarea "Autorización DG - Chat" del asesor (bandeja).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Send, Paperclip, Loader2, FileText, Lock, Info } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useThemeStore } from '../../store/themeStore';
import { autorizacionChatService, type AutorizacionChatMessage } from '../../services/autorizacionChat.service';
import { uploadsService } from '../../services/uploads.service';
import { useSocketAutorizacionChat } from '../../hooks/useSocket';

interface Props {
  idquote: string;
  // Opcional: título que mostramos arriba del chat (ej. "Chat con Diana").
  titulo?: string;
}

export function AutorizacionChatPanel({ idquote, titulo }: Props) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const isDark = useThemeStore((s) => s.theme) === 'dark';

  const [mensaje, setMensaje] = useState('');
  const [uploading, setUploading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data, refetch } = useQuery({
    queryKey: ['autorizacion-chat', idquote],
    queryFn: () => autorizacionChatService.getChat(idquote),
    // Polling 10s como fallback por si el socket cae (mismo patrón que tickets).
    refetchInterval: 10000,
  });
  const mensajes: AutorizacionChatMessage[] = data?.mensajes ?? [];
  const congelado = !!data?.congelado;

  // Real-time
  const handleNuevoChat = useCallback(() => {
    refetch();
  }, [refetch]);
  useSocketAutorizacionChat(idquote, handleNuevoChat);

  // Mark read al llegar mensajes
  useEffect(() => {
    if (mensajes.length > 0) {
      const lastId = mensajes[mensajes.length - 1].id;
      autorizacionChatService.markRead(idquote, lastId).then(() => {
        queryClient.invalidateQueries({ queryKey: ['autorizacion-chat-unread'] });
      }).catch(() => { /* no bloquear si falla */ });
    }
  }, [mensajes, idquote, queryClient]);

  // Auto scroll
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [mensajes]);

  const sendMutation = useMutation({
    mutationFn: (payload: { mensaje?: string; archivo_url?: string; archivo_nombre?: string; archivo_tipo?: string }) =>
      autorizacionChatService.createMessage(idquote, payload),
    onSuccess: () => {
      setMensaje('');
      refetch();
    },
  });

  const handleSend = () => {
    const t = mensaje.trim();
    if (!t) return;
    sendMutation.mutate({ mensaje: t });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return;
    setUploading(true);
    try {
      const uploaded = await uploadsService.uploadFile(file, 'autorizacion-chat');
      sendMutation.mutate({
        archivo_url: uploaded.url,
        archivo_nombre: uploaded.originalName,
        archivo_tipo: file.type.startsWith('image/') ? 'image' : 'file',
      });
    } catch {
      // silently fail
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className={`rounded-xl border ${isDark ? 'border-indigo-500/20 bg-zinc-900/40' : 'border-indigo-200 bg-indigo-50/30'} overflow-hidden`}>
      <div className={`px-4 py-2.5 flex items-center justify-between border-b ${isDark ? 'border-indigo-500/20 bg-indigo-500/10' : 'border-indigo-200 bg-indigo-100/50'}`}>
        <h3 className={`text-sm font-semibold flex items-center gap-2 ${isDark ? 'text-indigo-200' : 'text-indigo-700'}`}>
          <MessageSquare className="h-4 w-4" /> {titulo || 'Chat de la autorización'}
        </h3>
        {congelado && (
          <span className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full ${isDark ? 'bg-zinc-700/60 text-zinc-300' : 'bg-gray-200 text-gray-600'}`}>
            <Lock className="h-3 w-3" /> Cerrado
          </span>
        )}
      </div>

      <div className={`p-3 min-h-[180px] max-h-[320px] overflow-y-auto space-y-2.5`}>
        {mensajes.length === 0 && (
          <p className={`text-center text-xs py-6 ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
            Aún no hay mensajes en este chat.
          </p>
        )}
        {mensajes.map((m) => {
          if (m.es_sistema) {
            return (
              <div key={m.id} className="flex justify-center">
                <div className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${isDark ? 'border-zinc-700 bg-zinc-800/60 text-zinc-300' : 'border-gray-200 bg-white text-gray-600'}`}>
                  <Info className="h-3 w-3" /> {m.mensaje}
                </div>
              </div>
            );
          }
          const isMe = m.usuario_id === user?.id;
          return (
            <div key={m.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-xl px-3 py-2 ${isMe
                ? isDark ? 'bg-indigo-600/30 border border-indigo-500/30' : 'bg-indigo-100 border border-indigo-200'
                : isDark ? 'bg-zinc-800 border border-zinc-700' : 'bg-white border border-gray-200'
              }`}>
                <p className={`text-xs font-medium mb-1 ${isMe ? (isDark ? 'text-indigo-200' : 'text-indigo-700') : (isDark ? 'text-zinc-300' : 'text-gray-600')}`}>
                  {m.usuario_nombre}
                </p>
                {m.mensaje && (
                  <p className={`text-sm whitespace-pre-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>{m.mensaje}</p>
                )}
                {m.archivo_url && m.archivo_tipo === 'image' && (
                  <a href={m.archivo_url} target="_blank" rel="noopener noreferrer">
                    <img src={m.archivo_url} alt={m.archivo_nombre || 'Imagen'} className="max-h-40 rounded-lg mt-1 object-contain" />
                  </a>
                )}
                {m.archivo_url && m.archivo_tipo === 'file' && (
                  <a
                    href={m.archivo_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`flex items-center gap-2 mt-1 px-2 py-1.5 rounded-lg text-xs ${isDark ? 'bg-zinc-700/50 text-indigo-200 hover:bg-zinc-700' : 'bg-gray-100 text-indigo-700 hover:bg-gray-200'} transition-colors`}
                  >
                    <FileText className="h-4 w-4" />
                    {m.archivo_nombre || 'Archivo'}
                  </a>
                )}
                <p className={`text-[10px] mt-1 ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
                  {new Date(m.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={chatEndRef} />
      </div>

      {!congelado && (
        <div className={`p-3 border-t ${isDark ? 'border-indigo-500/20 bg-zinc-900/50' : 'border-indigo-200 bg-white/60'} flex items-end gap-2`}>
          <input
            type="file"
            ref={fileInputRef}
            className="hidden"
            onChange={handleFileUpload}
            accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || sendMutation.isPending}
            className={`p-2.5 rounded-xl border ${isDark ? 'border-indigo-500/20 bg-zinc-800 text-indigo-300 hover:bg-indigo-500/10' : 'border-indigo-200 bg-gray-50 text-indigo-600 hover:bg-indigo-50'} transition-colors flex-shrink-0 disabled:opacity-50`}
            title="Adjuntar archivo"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
          </button>
          <textarea
            value={mensaje}
            onChange={(e) => setMensaje(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder="Escribe un mensaje…"
            className={`flex-1 px-3 py-2.5 rounded-xl border ${isDark ? 'border-indigo-500/20 bg-zinc-800/80 text-white placeholder:text-zinc-500' : 'border-indigo-200 bg-gray-50 text-gray-900 placeholder:text-gray-400'} text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 resize-none`}
          />
          <button
            onClick={handleSend}
            disabled={!mensaje.trim() || sendMutation.isPending}
            className="p-2.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 transition-all flex-shrink-0"
          >
            {sendMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      )}
      {congelado && (
        <div className={`px-4 py-2 text-[11px] text-center border-t ${isDark ? 'border-indigo-500/20 bg-zinc-900/60 text-zinc-400' : 'border-indigo-200 bg-gray-50 text-gray-500'}`}>
          La autorización ya fue resuelta — el chat queda como registro histórico.
        </div>
      )}
    </div>
  );
}
