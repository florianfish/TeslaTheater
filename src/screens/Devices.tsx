import { useEffect, useState } from 'react';
import { Car, Lock, LogOut, Monitor, Plus, Smartphone } from 'lucide-react';
import { api, daysUntil, relative, type DeviceInfo, type Me } from '../api';
import { BackButton, Button, Message } from '../ui';

interface Settings {
  pinEnabled: boolean;
  pinLength: number;
  lockMinutes: number;
  sessionDays: number;
  maxPinAttempts: number;
  adminLogin: boolean;
  refreshHours: number;
  directPlay: boolean;
  trustedProxy: 'none' | 'zoraxy' | 'cloudflare';
}

const iconFor = (name: string) => (/tesla|model|voiture|car/i.test(name) ? Car : /phone|téléphone|mobile/i.test(name) ? Smartphone : Monitor);

export default function Devices({ me, onChange }: { me: Me; onChange: () => void }) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState('');

  const load = () =>
    api<{ devices: DeviceInfo[]; settings: Settings }>('api/devices')
      .then((d) => {
        setDevices(d.devices);
        setSettings(d.settings);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const revoke = async (d: DeviceInfo) => {
    if (!window.confirm(`Révoquer « ${d.name} » ? Il faudra le rejumeler.`)) return;
    try {
      await api(`api/devices/${d.id}`, { method: 'DELETE' });
      if (d.current) onChange();
      else load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const revokeAll = async () => {
    if (!window.confirm('Déconnecter tous les appareils ?')) return;
    await api('api/devices/revoke-all', { body: {} }).catch((e) => setError(e.message));
    load();
  };

  const lockNow = async () => {
    await api('api/lock', { body: {} });
    onChange();
  };

  const logout = async () => {
    await api('api/logout', { body: {} });
    onChange();
  };

  const rows: [string, string, string][] = settings
    ? [
        ['Code PIN', settings.pinEnabled ? 'Demandé à l’ouverture' : 'Désactivé (option de l’add-on)', settings.pinEnabled ? `${settings.pinLength} chiffres` : 'Aucun'],
        ['Verrouillage auto', 'Après inactivité', `${settings.lockMinutes} min`],
        ['Durée de session', 'Avant nouveau jumelage', `${settings.sessionDays} jours`],
        ['Tentatives PIN', 'Puis appareil révoqué', String(settings.maxPinAttempts)],
        ['Actualisation des sources', 'Automatique', settings.refreshHours ? `toutes les ${settings.refreshHours} h` : 'manuelle'],
        ['Lecture directe', settings.directPlay ? 'Fournisseur d’abord, relais en secours' : 'Tout passe par le serveur', settings.directPlay ? 'activée' : 'désactivée'],
        ['Proxy de confiance', 'IP client pour les limites d’essais', { none: 'aucun', zoraxy: 'Zoraxy', cloudflare: 'Cloudflare' }[settings.trustedProxy] ?? settings.trustedProxy],
      ]
    : [];

  return (
    <main className="flex min-h-full flex-wrap gap-6 p-4 sm:gap-8 sm:p-8">
      <section aria-labelledby="h-dev" className="flex min-w-[min(100%,520px)] flex-1 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <BackButton />
          <h1 id="h-dev" className="m-0 text-[32px] font-bold tracking-tight">
            Appareils autorisés
          </h1>
          <div className="flex-1" />
          {me.role === 'admin' && (
            <a href="#/approuver" className="flex h-14 items-center gap-2.5 rounded-2xl bg-accent px-5 text-[17px] font-bold text-white">
              <Plus size={22} aria-hidden="true" /> Autoriser un appareil
            </a>
          )}
        </div>
        {devices.map((d) => {
          const Icon = iconFor(d.name);
          return (
            <div key={d.id} className="flex flex-wrap items-center gap-4 rounded-[18px] bg-card px-5 py-4">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px] bg-line text-soft">
                <Icon size={28} aria-hidden="true" />
              </span>
              <span className="flex min-w-[200px] flex-1 flex-col gap-1.5">
                <span className="flex items-center gap-2.5 text-[19px] font-semibold">
                  {d.name}
                  {d.current && <span className="rounded-lg bg-[#163D2B] px-2.5 py-0.5 text-[13px] font-bold text-ok">CET APPAREIL</span>}
                </span>
                <span className="text-[15px] text-muted">
                  Jumelé le {new Date(d.createdAt).toLocaleDateString('fr-FR')} · dernier accès {relative(d.lastSeen)} · expire dans{' '}
                  {daysUntil(d.expiresAt)} jours
                </span>
              </span>
              <Button variant="danger" onClick={() => revoke(d)} className="ml-auto">
                Révoquer
              </Button>
            </div>
          );
        })}
        {devices.length === 0 && <Message tone="info">Aucun appareil jumelé.</Message>}
        {error && <Message>{error}</Message>}
      </section>

      <section aria-labelledby="h-sec" className="flex w-[420px] max-w-full flex-col gap-3.5 rounded-3xl bg-panel p-7">
        <h2 id="h-sec" className="m-0 mb-1.5 text-2xl font-bold">
          Sécurité
        </h2>
        {rows.map(([label, hint, value]) => (
          <div key={label} className="flex min-h-16 items-center gap-3 border-b border-line">
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[17px] font-semibold">{label}</span>
              <span className="text-sm text-muted">{hint}</span>
            </span>
            <span className="rounded-xl bg-line px-4 py-3 text-base font-semibold">{value}</span>
          </div>
        ))}
        <p className="m-0 text-sm leading-normal text-muted">Ces réglages se changent dans la configuration de l’add-on Home Assistant.</p>
        <p className="m-0 text-sm text-[#5C626C]">Tesla IPTV v{me.version}</p>
        <div className="flex-1" />
        {me.role === 'device' && me.pinEnabled && (
          <Button onClick={lockNow} className="h-[60px]">
            <Lock size={20} aria-hidden="true" /> Verrouiller maintenant
          </Button>
        )}
        {me.role === 'admin' && (
          <>
            <Button variant="danger" onClick={revokeAll} className="h-[60px]">
              Déconnecter tous les appareils
            </Button>
            <Button variant="ghost" onClick={logout}>
              <LogOut size={20} aria-hidden="true" /> Fermer la session administrateur
            </Button>
          </>
        )}
      </section>
    </main>
  );
}
