import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/authprovider.jsx';
import { authenticated, paged, write } from '../../api/workspace.js';
import StoreInformation from '../vendor/components/StoreInformation.jsx';
import VerificationProgress from '../vendor/components/VerificationProgress.jsx';
import '../vendor/styles/vendorStoreProfile.css';
import { PageControls, Records, RequestError, Resource, Workspace, useMutation, useResource } from './components/Workspace.jsx';

const profilePath = '/vendor/profile';
const loadProfile = () => authenticated(profilePath).catch(error => {
  if (error.code === 'VENDOR_PROFILE_NOT_FOUND') return null;
  throw error;
});
const vendorTargets = { PENDING: ['VERIFIED', 'REJECTED'], VERIFIED: ['SUSPENDED'], SUSPENDED: ['VERIFIED'] };

function ProfileForm({ profile, mutation, save, cancel }) {
  return <form className="es-workspace-form" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    save({ name: fields.get('name'), address: fields.get('address') || null,
      description: fields.get('description') || null, verificationEvidence: fields.get('evidence') });
  }}>
    <label>Nama toko<input name="name" maxLength="120" defaultValue={profile?.name} required /></label>
    <label>Alamat toko<textarea name="address" maxLength="500" defaultValue={profile?.address} /></label>
    <label>Deskripsi<textarea name="description" maxLength="2000" defaultValue={profile?.description} /></label>
    <label>Bukti verifikasi pribadi<textarea name="evidence" maxLength="2000" defaultValue={profile?.verificationEvidence} required /></label>
    <div className="es-workspace-actions">
      <button disabled={mutation.pending}>{profile ? 'Simpan' : 'Kirim profil untuk verifikasi'}</button>
      {cancel && <button type="button" onClick={cancel}>Batal</button>}
    </div>
  </form>;
}

export function VendorProfile() {
  const { user } = useAuth();
  const result = useResource(loadProfile);
  const mutation = useMutation();
  const [editing, setEditing] = useState(false);
  const dismiss = () => setEditing(false);
  return <Workspace title="Store Profile" icon="store">
    <RequestError error={mutation.error} />
    <Resource result={result}>{profile => {
      const save = body => {
        const payload = profile ? Object.fromEntries(Object.entries(body).filter(([key, value]) => value !== profile[key])) : body;
        if (!Object.keys(payload).length) { dismiss(); return; }
        mutation.run(() => write(profilePath, profile ? 'PATCH' : 'POST', payload),
          () => { dismiss(); result.reload(); }, result.reload);
      };
      if (!profile) return <section className="es-workspace-card"><h2>Buat profil toko</h2>
        <ProfileForm mutation={mutation} save={save} /></section>;
      const vendor = { ...profile, storeName: profile.name, owner: user, accountStatus: 'ACTIVE',
        evidence: { available: Boolean(profile.verificationEvidence), reference: profile.verificationEvidence } };
      const permissions = { canEdit: true, canResubmit: profile.verificationStatus === 'REJECTED' };
      return <><div className="es-workspace-grid">
        <StoreInformation vendor={vendor} permissions={permissions} disabled={mutation.pending} onEdit={() => setEditing(true)} />
        <VerificationProgress vendor={vendor} permissions={permissions} disabled={mutation.pending} onResubmit={() =>
          mutation.run(() => write(`${profilePath}/resubmit`, 'POST', {}), result.reload, result.reload)} />
      </div>
        {editing && <section className="es-workspace-card"><h2>Edit profil dan bukti</h2>
          <ProfileForm profile={profile} mutation={mutation} save={save} cancel={dismiss} /></section>}
      </>;
    }}</Resource>
  </Workspace>;
}

export function AdminDirectory({ type }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const path = `/admin/${type}`;
  const vendor = type === 'vendors';
  const result = useResource(useCallback(() => paged(
    search ? `${path}?search=${encodeURIComponent(search)}` : path, page,
  ), [path, page, search]));
  return <Workspace title={vendor ? 'Vendor Verification' : 'User Management'} icon={vendor ? 'verification' : 'users'}>
    <form className="es-workspace-form" onSubmit={event => {
      event.preventDefault();
      setSearch(new FormData(event.currentTarget).get('search').trim());
      setPage(1);
    }}><label>Cari<input name="search" type="search" maxLength="100" /></label><button>Cari</button></form>
    <Resource result={result}>{data => <>
      <Records headers={['Nama', 'Akun', 'Status']} rows={data.items.map(item =>
        [item.id, <Link to={`${path}/${item.id}`}>{item.name}</Link>, vendor ? item.owner?.name ?? item.owner?.email : item.email,
          vendor ? item.verificationStatus : item.accountStatus])} />
      <PageControls pagination={data.pagination} setPage={setPage} />
    </>}</Resource>
  </Workspace>;
}

export function AdminDetail({ type }) {
  const { id } = useParams();
  const vendor = type === 'vendors';
  const path = `/admin/${type}/${encodeURIComponent(id)}`;
  const result = useResource(useCallback(() => authenticated(path, { includeResponseMetadata: true }), [path]));
  const mutation = useMutation();
  return <Workspace title={vendor ? 'Detail verifikasi vendor' : 'Detail akun'} icon={vendor ? 'verification' : 'users'}>
    <RequestError error={mutation.error} />
    <Resource result={result}>{({ data, metadata }) => {
      const actions = vendor ? vendorTargets[data.verificationStatus] ?? [] :
        data.role === 'ADMIN' ? [] : [data.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'];
      return <section className="es-workspace-card">
        <h2>{data.name}</h2>
        {vendor ? <>
          <p>Status {data.verificationStatus} · Pemilik {data.owner?.name} · {data.owner?.accountStatus}</p>
          <p>{data.description}</p><p>{data.address}</p>
          <p>Bukti verifikasi pribadi · {data.verificationEvidence ?? '—'}</p>
          {!metadata.etag && actions.length > 0 && <p role="status">Verifikasi tidak tersedia. Muat ulang detail setelah AV39 aktif.</p>}
        </> : <p>{data.email} · {data.role} · {data.accountStatus}</p>}
        <div className="es-workspace-actions">{actions.map(status => <button key={status}
          disabled={mutation.pending || (vendor && !metadata.etag)} onClick={() => {
            if (!window.confirm(`Ubah status ke ${status}?`)) return;
            mutation.run(() => vendor ?
              write(`${path}/verification`, 'PATCH', { verificationStatus: status }, { 'If-Match': metadata.etag }) :
              write(`${path}/status`, 'PATCH', { accountStatus: status }), result.reload, result.reload);
          }}>{status}</button>)}</div>
      </section>;
    }}</Resource>
  </Workspace>;
}

const loadActivity = () => authenticated('/admin/dashboard/overview');
export function AdminActivity() {
  const result = useResource(loadActivity);
  return <Workspace title="Aktivitas terbaru" icon="audit">
    <p>Aktivitas dari dashboard admin. API audit terpisah belum tersedia.</p>
    <Resource result={result}>{data => <Records headers={['Aksi', 'Hasil', 'Waktu']} rows={data.recentActivity.map(item =>
      [item.id, item.action, item.result, item.createdAt])} />}</Resource>
  </Workspace>;
}
