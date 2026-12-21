import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Film,
  ListMusic,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import {
  KaraokeVideoItem,
  PlaylistRecord,
  formatTime,
} from '../types/studio';

interface PlaylistColumnProps {
  videos: KaraokeVideoItem[];
  playlists: PlaylistRecord[];
  activePlaylistId: string;
  activeVideoId: string | null;
  onSelectPlaylist: (id: string) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (id: string) => void;
  onSelectVideo: (videoId: string) => void;
  onAddVideoToPlaylist: (videoId: string) => void;
  onRemoveVideoFromPlaylist: (videoId: string) => void;
  onMoveInPlaylist: (index: number, direction: -1 | 1) => void;
  onDeleteVideoFromDb: (videoId: string) => void;
  onOpenAddModal: (tab: 'youtube' | 'local') => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
  onCreateDemoVideo: () => void;
  demoLoading: boolean;
}

export const PlaylistColumn: React.FC<PlaylistColumnProps> = ({
  videos,
  playlists,
  activePlaylistId,
  activeVideoId,
  onSelectPlaylist,
  onCreatePlaylist,
  onDeletePlaylist,
  onSelectVideo,
  onAddVideoToPlaylist,
  onRemoveVideoFromPlaylist,
  onMoveInPlaylist,
  onDeleteVideoFromDb,
  onOpenAddModal,
  onExportBackup,
  onImportBackup,
  onCreateDemoVideo,
  demoLoading,
}) => {
  const [pane, setPane] = useState<'playlist' | 'database'>('playlist');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'youtube' | 'local'>('all');
  const [newPlaylistOpen, setNewPlaylistOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) ?? playlists[0] ?? null,
    [playlists, activePlaylistId]
  );

  const videoMap = useMemo(() => {
    const m = new Map<string, KaraokeVideoItem>();
    for (const v of videos) m.set(v.id, v);
    return m;
  }, [videos]);

  const playlistItems = useMemo(() => {
    if (!activePlaylist) return [];
    return activePlaylist.videoIds
      .map((id) => videoMap.get(id))
      .filter((v): v is KaraokeVideoItem => Boolean(v));
  }, [activePlaylist, videoMap]);

  const filteredDbVideos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      if (sourceFilter !== 'all' && v.source !== sourceFilter) return false;
      if (
        q &&
        !v.title.toLowerCase().includes(q) &&
        !(v.artist || '').toLowerCase().includes(q) &&
        !(v.keySignature || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [videos, search, sourceFilter]);

  const submitNewPlaylist = () => {
    const name = newPlaylistName.trim();
    if (!name) return;
    onCreatePlaylist(name);
    setNewPlaylistName('');
    setNewPlaylistOpen(false);
  };

  return (
    <aside className="flex h-full flex-col rounded-xl border border-white/10 bg-[#12151E]">
      <input
        ref={backupInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportBackup(f);
          e.target.value = '';
        }}
      />

      {/* Primary Add buttons */}
      <div className="border-b border-white/10 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Playlist &amp; Video</h2>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {videos.length} tersimpan
          </span>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onOpenAddModal('youtube')}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white transition hover:bg-violet-500"
          >
            <Youtube className="h-3.5 w-3.5" />
            YouTube
          </button>
          <button
            type="button"
            onClick={() => onOpenAddModal('local')}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#181C28] px-3 text-xs font-semibold text-slate-100 transition hover:bg-white/10"
          >
            <Film className="h-3.5 w-3.5" />
            Download
          </button>
        </div>

        {/* Pane switch */}
        <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-[#0B0D12] p-1">
          <button
            type="button"
            onClick={() => setPane('playlist')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              pane === 'playlist'
                ? 'bg-[#1F2433] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ListMusic className="h-3.5 w-3.5" />
            Playlist ({playlistItems.length})
          </button>
          <button
            type="button"
            onClick={() => setPane('database')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              pane === 'database'
                ? 'bg-[#1F2433] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Semua Video
          </button>
        </div>
      </div>

      {/* BODY */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {pane === 'playlist' ? (
          <div className="space-y-3">
            {/* Playlist selector */}
            <div className="flex items-center gap-1.5">
              <select
                value={activePlaylist?.id ?? ''}
                onChange={(e) => onSelectPlaylist(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B0D12] px-2.5 py-2 text-xs font-medium text-white focus:border-violet-500 focus:outline-none"
              >
                {playlists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} ({pl.videoIds.length})
                  </option>
                ))}
              </select>
              <button
                type="button"
                title="Buat playlist baru"
                onClick={() => setNewPlaylistOpen((v) => !v)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0B0D12] text-slate-200 hover:border-violet-400 hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>
              {playlists.length > 1 && activePlaylist && (
                <button
                  type="button"
                  title="Hapus playlist aktif"
                  onClick={() => onDeletePlaylist(activePlaylist.id)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0B0D12] text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {newPlaylistOpen && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitNewPlaylist();
                  }}
                  placeholder="Nama playlist baru…"
                  className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#0B0D12] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={submitNewPlaylist}
                  className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                >
                  Simpan
                </button>
              </div>
            )}

            {/* Playlist rows */}
            {playlistItems.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/12 bg-[#0B0D12]/60 px-4 py-6 text-center">
                <p className="text-xs font-medium text-slate-300">Playlist masih kosong</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  Tambahkan link YouTube, pilih file MP4 download, atau coba video demo lokal.
                </p>
                <button
                  type="button"
                  disabled={demoLoading}
                  onClick={onCreateDemoVideo}
                  className="mt-3 rounded-lg border border-white/12 bg-[#181C28] px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-white/10 disabled:opacity-50"
                >
                  {demoLoading ? 'Menyiapkan demo…' : 'Coba Video Demo (Lokal)'}
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                {playlistItems.map((item, idx) => {
                  const isActive = item.id === activeVideoId;
                  return (
                    <div
                      key={item.id}
                      className={`group rounded-lg border p-2.5 transition ${
                        isActive
                          ? 'border-violet-500/60 bg-violet-500/12'
                          : 'border-white/8 bg-[#0B0D12]/70 hover:border-white/18'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectVideo(item.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="truncate text-xs font-semibold text-white">
                              {item.title}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-400">
                            <span>{item.source === 'youtube' ? 'YouTube' : 'Download'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatTime(item.durationSec)}</span>
                            {item.isMarked && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-300">Ditandai</span>
                              </>
                            )}
                            {item.keySignature && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{item.keySignature}</span>
                              </>
                            )}
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onMoveInPlaylist(idx, -1)}
                            title="Geser ke atas"
                            className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white disabled:opacity-25"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === playlistItems.length - 1}
                            onClick={() => onMoveInPlaylist(idx, 1)}
                            title="Geser ke bawah"
                            className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white disabled:opacity-25"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveVideoFromPlaylist(item.id)}
                            title="Keluarkan dari playlist"
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Search & filter */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari judul, artis, atau nada…"
                className="w-full rounded-lg border border-white/10 bg-[#0B0D12] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#0B0D12] p-0.5">
              {[
                { id: 'all' as const, label: 'Semua' },
                { id: 'youtube' as const, label: 'YouTube' },
                { id: 'local' as const, label: 'Download' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSourceFilter(opt.id)}
                  className={`flex-1 rounded-md py-1 text-[11px] font-medium transition ${
                    sourceFilter === opt.id
                      ? 'bg-[#1F2433] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {filteredDbVideos.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Belum ada video yang sesuai di database lokal.
              </p>
            ) : (
              <div className="space-y-1.5">
                {filteredDbVideos.map((item) => {
                  const isActive = item.id === activeVideoId;
                  const inPlaylist = activePlaylist?.videoIds.includes(item.id) ?? false;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border p-2.5 transition ${
                        isActive
                          ? 'border-violet-500/60 bg-violet-500/12'
                          : 'border-white/8 bg-[#0B0D12]/70 hover:border-white/18'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectVideo(item.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-semibold text-white">
                            {item.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-400">
                            <span>{item.source === 'youtube' ? 'YouTube' : 'Download'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatTime(item.durationSec)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[10px] tabular-nums">
                              A:{formatTime(item.markers.awal.startSec)} R:{formatTime(item.markers.reff.startSec)}
                            </span>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          {!inPlaylist && (
                            <button
                              type="button"
                              onClick={() => onAddVideoToPlaylist(item.id)}
                              title="Masukkan ke playlist aktif"
                              className="rounded border border-white/10 bg-[#181C28] p-1 text-slate-200 hover:border-violet-400 hover:text-white"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteVideoFromDb(item.id)}
                            title="Hapus permanen dari database lokal"
                            className="rounded p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer: Local DB JSON Backup */}
      <div className="flex items-center gap-2 border-t border-white/10 p-3">
        <button
          type="button"
          onClick={onExportBackup}
          disabled={videos.length === 0}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0D12] py-1.5 text-[11px] font-medium text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" />
          Backup DB
        </button>
        <button
          type="button"
          onClick={() => backupInputRef.current?.click()}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0D12] py-1.5 text-[11px] font-medium text-slate-300 hover:bg-white/10 hover:text-white"
        >
          <Upload className="h-3.5 w-3.5" />
          Pulihkan
        </button>
      </div>
    </aside>
  );
};
