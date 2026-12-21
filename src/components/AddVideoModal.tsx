import React, { useRef, useState } from 'react';
import { Film, Upload, X, Youtube } from 'lucide-react';
import { extractYouTubeId } from '../types/studio';

interface AddVideoModalProps {
  initialTab: 'youtube' | 'local';
  onClose: () => void;
  onAddYouTube: (payload: {
    title: string;
    artist: string;
    youtubeUrl: string;
    youtubeId: string;
    thumbnailUrl?: string;
    addToPlaylist: boolean;
  }) => void;
  onAddLocalFile: (file: File, customTitle: string, addToPlaylist: boolean) => void;
}

export const AddVideoModal: React.FC<AddVideoModalProps> = ({
  initialTab,
  onClose,
  onAddYouTube,
  onAddLocalFile,
}) => {
  const [tab, setTab] = useState<'youtube' | 'local'>(initialTab);
  const [ytUrl, setYtUrl] = useState('');
  const [ytTitle, setYtTitle] = useState('');
  const [ytArtist, setYtArtist] = useState('');
  const [ytThumb, setYtThumb] = useState('');
  const [fetchingInfo, setFetchingInfo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addToPlaylist, setAddToPlaylist] = useState(true);
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localTitle, setLocalTitle] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const detectedId = extractYouTubeId(ytUrl);

  const fetchYoutubeInfo = async () => {
    const id = extractYouTubeId(ytUrl);
    if (!id) {
      setError('Tempel link YouTube yang valid (youtube.com/watch?v=... atau youtu.be/...).');
      return;
    }
    setError(null);
    setFetchingInfo(true);
    try {
      const normalized = `https://www.youtube.com/watch?v=${id}`;
      const res = await fetch(`/api/youtube/info?url=${encodeURIComponent(normalized)}`);
      const data = (await res.json().catch(() => ({}))) as {
        title?: string;
        author?: string;
        thumbnailUrl?: string;
        error?: string;
      };
      if (res.ok && data.title) {
        setYtTitle(data.title);
        if (data.author && !ytArtist) setYtArtist(data.author);
        if (data.thumbnailUrl) setYtThumb(data.thumbnailUrl);
      } else {
        setError(data.error || 'Info judul tidak bisa diambil otomatis — silakan ketik judul manual.');
      }
    } catch {
      setError('Tidak dapat terhubung untuk membaca judul. Anda tetap bisa mengetik judul manual.');
    } finally {
      setFetchingInfo(false);
    }
  };

  const submitYouTube = (e: React.FormEvent) => {
    e.preventDefault();
    const id = extractYouTubeId(ytUrl);
    if (!id) {
      setError('Link YouTube tidak valid.');
      return;
    }
    const finalTitle = ytTitle.trim() || `Video YouTube (${id})`;
    onAddYouTube({
      title: finalTitle,
      artist: ytArtist.trim(),
      youtubeUrl: `https://www.youtube.com/watch?v=${id}`,
      youtubeId: id,
      thumbnailUrl: ytThumb || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      addToPlaylist,
    });
    onClose();
  };

  const submitLocal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localFile) {
      setError('Pilih file video hasil download terlebih dahulu.');
      return;
    }
    onAddLocalFile(localFile, localTitle.trim(), addToPlaylist);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-white/12 bg-[#12151E] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-white">Tambah Video ke Database Lokal</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          {/* Switch YouTube / Local */}
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-[#0B0D12] p-1">
            <button
              type="button"
              onClick={() => { setTab('youtube'); setError(null); }}
              className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition ${
                tab === 'youtube' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Youtube className="h-4 w-4" />
              Link YouTube
            </button>
            <button
              type="button"
              onClick={() => { setTab('local'); setError(null); }}
              className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition ${
                tab === 'local' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Film className="h-4 w-4" />
              Video Download
            </button>
          </div>

          {error && (
            <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {tab === 'youtube' ? (
            <form onSubmit={submitYouTube} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Link atau ID Video YouTube
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={ytUrl}
                    onChange={(e) => setYtUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="min-w-0 flex-1 rounded-lg border border-white/12 bg-[#0B0D12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={fetchingInfo || !detectedId}
                    onClick={() => void fetchYoutubeInfo()}
                    className="shrink-0 rounded-lg border border-white/12 bg-[#181C28] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    {fetchingInfo ? '…' : 'Ambil Info'}
                  </button>
                </div>
              </div>

              {detectedId && (
                <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-[#0B0D12] p-2">
                  <img
                    src={ytThumb || `https://i.ytimg.com/vi/${detectedId}/hqdefault.jpg`}
                    alt="Thumbnail YouTube"
                    className="h-12 w-20 rounded object-cover"
                  />
                  <div className="min-w-0 text-[11px] text-slate-400">
                    <div className="truncate font-medium text-emerald-300">ID terdeteksi</div>
                    <div className="font-mono text-white">{detectedId}</div>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Judul Lagu</label>
                <input
                  type="text"
                  value={ytTitle}
                  onChange={(e) => setYtTitle(e.target.value)}
                  placeholder="Contoh: Bapa Yang Kekal (Karaoke)"
                  className="w-full rounded-lg border border-white/12 bg-[#0B0D12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Channel / Penyanyi (opsional)
                </label>
                <input
                  type="text"
                  value={ytArtist}
                  onChange={(e) => setYtArtist(e.target.value)}
                  placeholder="Contoh: NDC Worship Karaoke"
                  className="w-full rounded-lg border border-white/12 bg-[#0B0D12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={addToPlaylist}
                  onChange={(e) => setAddToPlaylist(e.target.checked)}
                  className="accent-violet-500"
                />
                Langsung masukkan ke playlist aktif
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/10"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
                >
                  Simpan YouTube
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={submitLocal} className="space-y-3">
              <input
                ref={fileRef}
                type="file"
                accept="video/*,audio/*,.mp4,.webm,.mov,.mkv,.m4v,.mp3,.wav"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setLocalFile(f);
                  if (f && !localTitle) {
                    setLocalTitle(f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim());
                  }
                  setError(null);
                }}
              />

              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center rounded-lg border border-dashed border-white/20 bg-[#0B0D12] px-4 py-7 text-center transition hover:border-violet-400"
              >
                <Upload className="mb-2 h-6 w-6 text-violet-400" />
                <span className="text-xs font-semibold text-white">
                  {localFile ? localFile.name : 'Pilih file MP4 / WebM / MOV hasil download'}
                </span>
                <span className="mt-1 text-[11px] text-slate-500">
                  Disimpan di database lokal lengkap dengan dual-deck crossfade halus
                </span>
              </button>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Judul Lagu (opsional)
                </label>
                <input
                  type="text"
                  value={localTitle}
                  onChange={(e) => setLocalTitle(e.target.value)}
                  placeholder="Otomatis dari nama file jika kosong"
                  className="w-full rounded-lg border border-white/12 bg-[#0B0D12] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={addToPlaylist}
                  onChange={(e) => setAddToPlaylist(e.target.checked)}
                  className="accent-violet-500"
                />
                Langsung masukkan ke playlist aktif
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/10"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
                >
                  Simpan Video
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
