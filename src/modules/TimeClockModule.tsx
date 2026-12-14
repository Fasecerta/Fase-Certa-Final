import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Clock, MapPin, RefreshCw, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  erpDoc,
  erpServerTimestamp,
  erpSetDoc,
  isOperatorSession,
} from '../lib/erpDb';
import { OperationType, handleDbError as handleFirestoreError } from '../lib/erpDb';
import { compressImageFile, formatDateTime, generateDocId } from '../lib/format';
import { StaffMember, TimeEntry } from '../types/erp';

const PUNCH_LABELS: Record<TimeEntry['type'], string> = {
  entrada: 'Entrada',
  saida_almoco: 'Saída Almoço',
  retorno_almoco: 'Retorno Almoço',
  saida: 'Saída / Fim de Expediente',
};

export function TimeClockModule({
  timeEntries,
  staffList,
  onToast,
}: {
  timeEntries: TimeEntry[];
  staffList: StaffMember[];
  onToast: (type: 'success' | 'error', text: string) => void;
}) {
  const { currentUserUid, currentUserName, hasPermission } = useAuth();
  const canViewAll = hasPermission('canViewAllStaffRecords');

  const [punchType, setPunchType] = useState<TimeEntry['type']>('entrada');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [filterEmployeeUid, setFilterEmployeeUid] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      setCameraError(
        'Não foi possível abrir a câmera ao vivo neste navegador. Use o botão "Enviar / Tirar Foto" abaixo.'
      );
    }
  };

  const captureSelfieFromVideo = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    const w = 320;
    const h = Math.round((video.videoHeight / (video.videoWidth || 1)) * w) || 240;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    setSelfieDataUrl(dataUrl);
    stopCamera();
  };

  const handleFallbackPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 360, 0.65);
      setSelfieDataUrl(compressed);
    } catch {
      onToast('error', 'Não foi possível processar a foto selecionada.');
    }
  };

  const captureGeolocation = () => {
    setGeoError('');
    setGeoLoading(true);
    if (!navigator.geolocation) {
      setGeoError('Geolocalização não suportada neste aparelho.');
      setGeoLoading(false);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          acc: Math.round(pos.coords.accuracy),
        });
        setGeoLoading(false);
      },
      () => {
        setGeoError('Permissão de localização negada ou GPS indisponível. Ative o GPS do celular e tente novamente.');
        setGeoLoading(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    captureGeolocation();
  }, []);

  const handleRegisterPunch = async () => {
    if (!currentUserUid) return;
    if (!selfieDataUrl) {
      onToast('error', 'Tire ou anexe a selfie no local antes de registrar o ponto.');
      return;
    }
    if (!coords) {
      onToast('error', 'Capture a localização GPS antes de registrar o ponto.');
      return;
    }

    setSubmitting(true);
    const entryId = generateDocId('ponto');
    try {
      await erpSetDoc(erpDoc('time_entries', entryId), {
        employeeUid: currentUserUid,
        employeeName: currentUserName || 'Colaborador',
        type: punchType,
        selfieDataUrl,
        latitude: coords.lat,
        longitude: coords.lng,
        accuracy: coords.acc,
        locationLabel: locationLabel.trim() || `GPS ±${coords.acc}m`,
        recordedAt: erpServerTimestamp(),
      });
      setSelfieDataUrl('');
      setLocationLabel('');
      onToast('success', `Ponto (${PUNCH_LABELS[punchType]}) registrado com selfie e geolocalização!`);
    } catch (err) {
      if (isOperatorSession()) {
        onToast('error', err instanceof Error ? err.message : 'Erro ao registrar ponto.');
      } else {
        handleFirestoreError(err, OperationType.CREATE, `time_entries/${entryId}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const visibleEntries = useMemo(() => {
    return timeEntries.filter((entry) => {
      if (!canViewAll) return entry.employeeUid === currentUserUid;
      if (filterEmployeeUid) return entry.employeeUid === filterEmployeeUid;
      return true;
    });
  }, [timeEntries, canViewAll, filterEmployeeUid, currentUserUid]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Cartão Mobile-First de Registro de Ponto */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 md:p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-navy-900 flex items-center gap-2">
            <Clock className="w-5 h-5 text-gold-500" />
            Ponto Eletrônico Mobile
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Capture sua selfie mostrando o local de trabalho e confirme sua localização GPS.
          </p>
        </div>

        {/* Seletor de Tipo de Batida (Touch >= 44px) */}
        <div className="grid grid-cols-2 gap-2">
          {(['entrada', 'saida_almoco', 'retorno_almoco', 'saida'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setPunchType(t)}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                punchType === t
                  ? 'bg-navy-900 text-white border-navy-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {PUNCH_LABELS[t]}
            </button>
          ))}
        </div>

        {/* Selfie / Câmera */}
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-navy-900">1. Selfie no Local</span>
            {selfieDataUrl && (
              <button
                type="button"
                onClick={() => setSelfieDataUrl('')}
                className="text-xs font-semibold text-red-600"
              >
                Refazer foto
              </button>
            )}
          </div>

          {selfieDataUrl ? (
            <img
              src={selfieDataUrl}
              alt="Selfie capturada para o ponto"
              className="w-full max-h-60 object-cover rounded-lg border border-slate-300"
            />
          ) : cameraActive ? (
            <div className="space-y-2">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full max-h-60 rounded-lg bg-slate-900 object-cover"
              />
              <button
                type="button"
                onClick={captureSelfieFromVideo}
                className="w-full min-h-[44px] rounded-xl bg-gold-400 text-navy-900 font-bold text-xs"
              >
                Capturar Selfie Agora
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={startCamera}
                className="flex-1 min-h-[44px] px-3 py-2.5 rounded-xl bg-navy-900 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4 text-gold-400" />
                Abrir Câmera Frontal
              </button>
              <label className="flex-1 min-h-[44px] px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-navy-900 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4" />
                Tirar / Enviar Foto
                <input
                  type="file"
                  accept="image/*"
                  capture="user"
                  onChange={handleFallbackPhoto}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {cameraError && <p className="text-[11px] text-amber-700">{cameraError}</p>}
        </div>

        {/* Geolocalização */}
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-navy-900 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-gold-500" />
              2. Geolocalização (GPS)
            </span>
            <button
              type="button"
              onClick={captureGeolocation}
              className="inline-flex items-center gap-1 text-xs font-semibold text-navy-900"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${geoLoading ? 'animate-spin' : ''}`} />
              Atualizar GPS
            </button>
          </div>

          {coords ? (
            <div className="text-xs space-y-1">
              <p className="font-mono text-slate-800">
                Lat: {coords.lat} · Lng: {coords.lng} (±{coords.acc}m)
              </p>
              <a
                href={`https://maps.google.com/?q=${coords.lat},${coords.lng}`}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-navy-800 underline"
              >
                Verificar posição no mapa
              </a>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {geoLoading ? 'Obtendo coordenadas do aparelho...' : geoError || 'Aguardando GPS.'}
            </p>
          )}

          <input
            value={locationLabel}
            onChange={(e) => setLocationLabel(e.target.value)}
            placeholder="Referência do local (ex: Obra Cliente João / Loja)"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
          />
        </div>

        <button
          type="button"
          disabled={submitting || !selfieDataUrl || !coords}
          onClick={handleRegisterPunch}
          className="w-full min-h-[48px] rounded-xl bg-gold-400 hover:bg-gold-300 text-navy-900 font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
        >
          <CheckCircle2 className="w-5 h-5" />
          {submitting ? 'Registrando Ponto...' : `Bater Ponto (${PUNCH_LABELS[punchType]})`}
        </button>
      </div>

      {/* Histórico Isolado (ou Completo para Admin) */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-navy-900">
              {canViewAll ? 'Espelho de Ponto da Equipe' : 'Meus Registros de Ponto'}
            </h3>
            <p className="text-xs text-slate-500">
              {canViewAll
                ? 'Auditoria com foto selfie e coordenadas geográficas.'
                : 'Seus registros individuais ficam visíveis apenas para você e para a gerência.'}
            </p>
          </div>
          {canViewAll && (
            <select
              value={filterEmployeeUid}
              onChange={(e) => setFilterEmployeeUid(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="">Todos os colaboradores</option>
              {staffList.map((s) => (
                <option key={s.uid} value={s.uid}>{s.name}</option>
              ))}
            </select>
          )}
        </div>

        <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
          {visibleEntries.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">Nenhum ponto registrado.</p>
          ) : (
            visibleEntries.map((entry) => (
              <div key={entry.id} className="py-3.5 flex items-center gap-4">
                <img
                  src={entry.selfieDataUrl}
                  alt={entry.employeeName}
                  className="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0"
                />
                <div className="flex-1 min-w-0 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-navy-900 truncate">
                      {entry.employeeName} · {PUNCH_LABELS[entry.type]}
                    </p>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {formatDateTime(entry.recordedAt)}
                    </span>
                  </div>
                  <p className="text-slate-600 truncate">{entry.locationLabel || 'Local verificado'}</p>
                  <a
                    href={`https://maps.google.com/?q=${entry.latitude},${entry.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-navy-800 hover:underline"
                  >
                    <MapPin className="w-3 h-3" />
                    {entry.latitude}, {entry.longitude}
                  </a>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
