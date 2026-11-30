// Jos 2026-11-30 (Asana #1220488881277680).
// Modal mínimo que envuelve el AutorizacionChatPanel para abrir el chat
// desde la bandeja del asesor cuando pica la tarea "Autorización DG - Chat".

import { X } from 'lucide-react';
import { useThemeStore } from '../../store/themeStore';
import { AutorizacionChatPanel } from './AutorizacionChatPanel';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  idquote: string;
  titulo?: string;
}

export function AutorizacionChatModal({ isOpen, onClose, idquote, titulo }: Props) {
  const isDark = useThemeStore((s) => s.theme) === 'dark';
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/70" onClick={onClose} />
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-10 w-full max-w-2xl rounded-2xl border shadow-2xl ${isDark ? 'bg-zinc-900 border-indigo-500/30' : 'bg-white border-indigo-200'} overflow-hidden`}
      >
        <div className={`px-5 py-3 flex items-center justify-between border-b ${isDark ? 'border-indigo-500/20 bg-indigo-500/10' : 'border-indigo-200 bg-indigo-50'}`}>
          <div>
            <div className={`text-[10px] uppercase tracking-wider font-semibold ${isDark ? 'text-indigo-300' : 'text-indigo-700'}`}>Autorización</div>
            <h2 className={`text-base font-bold ${isDark ? 'text-white' : 'text-gray-900'}`}>#{idquote}</h2>
          </div>
          <button
            onClick={onClose}
            className={`p-2 rounded-lg ${isDark ? 'hover:bg-zinc-800 text-zinc-300' : 'hover:bg-gray-100 text-gray-600'}`}
            title="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-4">
          <AutorizacionChatPanel idquote={idquote} titulo={titulo} />
        </div>
      </div>
    </div>
  );
}
