import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Loader2, MessageSquare, Send } from 'lucide-react';
import { notificacionesService } from '../../services/notificaciones.service';
import { useAuthStore } from '../../store/authStore';
import { UserAvatar } from '../../components/ui/user-avatar';
import { formatDate } from '../../lib/utils';
import { ComentarioTarea } from '../../types';

// Jos 2026-12-30 (Asana 1216760439486661): la bitácora de comentarios de las
// tareas de artes también debe verse y funcionar DENTRO de la tarea real
// (Revisión de artes, Corrección, Seguimiento...), no solo en la vista previa
// de Mis Tareas. Es la misma bitácora compartida por toda la cadena: el back
// (GET/POST /notificaciones/:id/comentarios) junta los comentarios de la
// revisión, la corrección y el seguimiento del mismo arte.

const URL_RE = /(https?:\/\/[^\s]+)/g;
const ES_URL = /^https?:\/\//;

function TextoConLinks({ text, className }: { text: string; className?: string }) {
  const partes = text.split(URL_RE);
  return (
    <p className={`whitespace-pre-wrap break-words ${className || ''}`}>
      {partes.map((parte, i) => (ES_URL.test(parte)
        ? <a key={i} href={parte} target="_blank" rel="noreferrer" className="underline text-purple-400 hover:text-purple-300">{parte}</a>
        : <Fragment key={i}>{parte}</Fragment>))}
    </p>
  );
}

export function BitacoraTareaArtes({ tareaId, isDark, defaultOpen = true }: {
  tareaId: number;
  isDark: boolean;
  defaultOpen?: boolean;
}) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const [abierta, setAbierta] = useState(defaultOpen);
  const [texto, setTexto] = useState('');

  const comentariosQuery = useQuery({
    queryKey: ['tarea-bitacora', tareaId],
    queryFn: () => notificacionesService.getComments(tareaId),
    enabled: !!tareaId,
    staleTime: 15_000,
  });

  const agregar = useMutation({
    mutationFn: (contenido: string) => notificacionesService.addComment(tareaId, contenido),
    onSuccess: () => {
      setTexto('');
      // La misma bitácora se ve en todas las tareas de la cadena y en la
      // vista previa de Mis Tareas: refrescar todo lo que la muestra.
      queryClient.invalidateQueries({ queryKey: ['tarea-bitacora'] });
      queryClient.invalidateQueries({ queryKey: ['notificaciones'] });
    },
  });

  const comentarios: ComentarioTarea[] = comentariosQuery.data || [];
  const enviar = () => {
    const t = texto.trim();
    if (!t || agregar.isPending) return;
    agregar.mutate(t);
  };

  return (
    <div className={`rounded-lg border ${isDark ? 'border-zinc-800 bg-zinc-900/40' : 'border-gray-200 bg-gray-50/60'}`}>
      <button
        type="button"
        onClick={() => setAbierta(v => !v)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}
      >
        <span className="inline-flex items-center gap-2">
          <MessageSquare className="h-3.5 w-3.5" />
          Bitácora
          {comentarios.length > 0 && (
            <span className={`px-1.5 py-0.5 rounded-full normal-case text-[10px] ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-white text-gray-500 border border-gray-200'}`}>{comentarios.length}</span>
          )}
        </span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${abierta ? 'rotate-180' : ''}`} />
      </button>

      {abierta && (
        <div className="px-3 pb-3 space-y-3">
          <div className="space-y-3 max-h-64 overflow-y-auto">
            {comentariosQuery.isLoading ? (
              <div className={`flex items-center gap-2 text-xs ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando bitácora...
              </div>
            ) : comentariosQuery.isError ? (
              <p className={`text-xs ${isDark ? 'text-red-300' : 'text-red-600'}`}>No se pudo cargar la bitácora.</p>
            ) : comentarios.length === 0 ? (
              <p className={`text-xs text-center py-2 ${isDark ? 'text-zinc-600' : 'text-gray-400'}`}>No hay comentarios aún</p>
            ) : (
              comentarios.map((c) => {
                const autor = c.autor_nombre || c.usuario_nombre || 'Usuario';
                return (
                  <div key={c.id} className="flex gap-2.5">
                    <UserAvatar nombre={autor} foto_perfil={c.autor_foto} size="md" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <span className={`text-xs font-medium ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>{autor}</span>
                        <span className={`text-[10px] ${isDark ? 'text-zinc-600' : 'text-gray-400'}`}>{formatDate(c.fecha)}</span>
                        {c.tarea_id && c.tarea_id !== tareaId && (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full ${isDark ? 'bg-indigo-500/15 text-indigo-300' : 'bg-indigo-50 text-indigo-700'}`}
                            title={c.tarea_titulo || `Tarea #${c.tarea_id}`}
                          >
                            {c.tarea_tipo || 'Tarea vinculada'}
                          </span>
                        )}
                      </div>
                      <TextoConLinks text={c.contenido} className={`text-sm leading-relaxed ${isDark ? 'text-zinc-400' : 'text-gray-600'}`} />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className={`flex items-start gap-2.5 pt-2 border-t ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
            <UserAvatar nombre={user?.nombre} foto_perfil={user?.foto_perfil} size="md" />
            <div className={`flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg border ${isDark ? 'bg-zinc-800/60 border-zinc-700' : 'bg-white border-gray-300'}`}>
              <input
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enviar(); } }}
                placeholder="Escribe un comentario..."
                className={`flex-1 bg-transparent text-sm focus:outline-none ${isDark ? 'text-white placeholder:text-zinc-600' : 'text-gray-900 placeholder:text-gray-400'}`}
              />
              <button
                type="button"
                onClick={enviar}
                disabled={!texto.trim() || agregar.isPending}
                className="p-1.5 rounded-md bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed"
                title="Enviar comentario"
              >
                {agregar.isPending ? <Loader2 className="h-3.5 w-3.5 text-white animate-spin" /> : <Send className="h-3.5 w-3.5 text-white" />}
              </button>
            </div>
          </div>
          {agregar.isError && (
            <p className={`text-[11px] ${isDark ? 'text-red-300' : 'text-red-600'}`}>
              No se pudo guardar el comentario: {agregar.error instanceof Error ? agregar.error.message : 'intenta de nuevo'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
