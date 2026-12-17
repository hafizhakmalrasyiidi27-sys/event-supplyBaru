import { useCallback, useState } from 'react';
import { Link, Outlet, useNavigate, useParams } from 'react-router-dom';
import { authenticated, money, paged, wibTimestamp, write } from '../../../api/workspace.js';
import { PageControls, Records, RequestError, Resource, Workspace, useMutation, useResource } from '../../dashboard-shared/components/Workspace.jsx';
import { marketplaceService } from '../api/marketplaceService.js';
import MarketplaceNavbar from '../components/MarketplaceNavbar.jsx';

const listsPath = '/procurement-lists';

export function MarketplaceNavigation() {
  const navigate = useNavigate();
  return <div className="marketplace-page es-workspace-market">
    <MarketplaceNavbar onSearch={search => navigate(`/marketplace?search=${encodeURIComponent(search)}`)} />
    <nav className="es-workspace-market-nav" aria-label="Marketplace">
      <Link to="/marketplace">Katalog</Link>
      <Link to="/marketplace/procurement">Daftar pengadaan</Link>
      <Link to="/marketplace/orders">Pesanan</Link>
    </nav>
    <Outlet />
  </div>;
}

function itemBody(form, type) {
  const data = new FormData(form);
  const body = { qty: Number(data.get('qty')), customSpecification: data.get('spec') || null };
  if (type === 'RENTAL') {
    body.rentalStartDate = data.get('start');
    body.rentalEndDate = data.get('end');
  }
  if (type === 'SERVICE') body.serviceScheduledAt = wibTimestamp(data.get('schedule'));
  return body;
}

function serviceInput(timestamp) {
  return timestamp ? new Date(Date.parse(timestamp) + 7 * 3600000).toISOString().slice(0, 16) : '';
}

function ItemFields({ product, item, scheduleRequired = true }) {
  return <>
    <label>Jumlah<input name="qty" type="number" step="1" min={product.minOrder} defaultValue={item?.qty ?? product.minOrder} required /></label>
    {product.transactionType === 'RENTAL' && <>
      <label>Tanggal mulai sewa (WIB)<input name="start" type="date" defaultValue={item?.rentalStartDate ?? ''} required /></label>
      <label>Tanggal pengembalian (WIB)<input name="end" type="date" defaultValue={item?.rentalEndDate ?? ''} required /></label>
    </>}
    {product.transactionType === 'SERVICE' && <label>Jadwal layanan (WIB)
      <input name="schedule" type="datetime-local" required={scheduleRequired} defaultValue={serviceInput(item?.serviceScheduledAt)} />
    </label>}
    <label>Spesifikasi khusus<textarea name="spec" defaultValue={item?.customSpecification ?? ''} /></label>
  </>;
}

function ProductOptions({ product }) {
  const [estimate, setEstimate] = useState(null);
  const [listPage, setListPage] = useState(1);
  const [added, setAdded] = useState(null);
  const mutation = useMutation();
  const lists = useResource(useCallback(() => paged(listsPath, listPage), [listPage]));
  return <section className="es-workspace-card"><h2>Estimasi dan pengadaan</h2>
    <RequestError error={mutation.error} />
    {estimate && <p role="status">{estimate.requiresQuotation ? 'Harga menunggu penawaran.' :
      `Estimasi backend: ${money(estimate.subtotal)}${estimate.rentalDays ? ` · ${estimate.rentalDays} hari` : ''}`}</p>}
    {added && <p role="status">Item tersimpan. <Link to={`/marketplace/procurement/${added}`}>Buka daftar</Link></p>}
    <form className="es-workspace-form" onChange={() => { setEstimate(null); setAdded(null); }} onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const mode = event.nativeEvent.submitter?.value;
      const type = product.transactionType;
      if (mode === 'estimate') {
        const data = new FormData(form);
        const dates = type === 'RENTAL' ? { rentalStartDate: data.get('start'), rentalEndDate: data.get('end') } : {};
        if (type === 'RENTAL' && (!dates.rentalStartDate || !dates.rentalEndDate)) {
          form.reportValidity();
          return;
        }
        mutation.run(() => marketplaceService.getProductPriceEstimate(product.id, data.get('qty'), dates), setEstimate);
        return;
      }
      const listId = new FormData(form).get('listId');
      if (!listId) return;
      const body = itemBody(form, type);
      mutation.run(() => write(`${listsPath}/${listId}/items`, 'POST', { productId: product.id, ...body }),
        () => setAdded(listId));
    }}>
      <fieldset disabled={mutation.pending} className="es-workspace-form">
        <ItemFields product={product} />
        <button value="estimate" formNoValidate>Hitung estimasi</button>
        <Resource result={lists}>{data => {
          const drafts = data.items.filter(list => list.status === 'DRAFT');
          return <><label>Daftar pengadaan<select name="listId" defaultValue="">
            <option value="">Pilih daftar draft</option>
            {drafts.map(list => <option key={list.id} value={list.id}>{list.eventName}</option>)}
          </select></label>
          <Link to="/marketplace/procurement">Buat atau kelola daftar pengadaan</Link>
          <button disabled={!drafts.length} value="add">Tambah item</button></>;
        }}</Resource>
      </fieldset>
    </form>
    <PageControls pagination={lists.data?.pagination} setPage={setListPage} />
  </section>;
}

export function ProductDetail() {
  const { productId } = useParams();
  const result = useResource(useCallback(() => marketplaceService.getProductById(productId), [productId]));
  return <Workspace title="Detail produk" icon="products"><Resource result={result}>{product => <>
    <div className="es-workspace-grid">
      <section className="es-workspace-card">
        <h2>{product.name}</h2>
        <p>{product.description}</p>
        <p>{product.transactionType} · {product.mechanism} · Min. {product.minOrder} {product.unit}</p>
        <Link to={`/marketplace/vendors/${product.vendor.id}`}>{product.vendor.name}</Link>
        <h3>Harga berdasarkan jumlah</h3>
        {product.mechanism === 'RFQ' ? <p>Harga ditentukan melalui penawaran.</p> :
          <Records headers={['Minimum', 'Maksimum', 'Harga per unit']} rows={product.priceTiers.map(tier =>
            [tier.minQty, tier.minQty, tier.maxQty ?? 'Tanpa batas', money(tier.unitPrice)])} />}
      </section>
      <ProductOptions key={product.id} product={product} />
    </div>
  </>}</Resource></Workspace>;
}

export function PublicVendor() {
  const { vendorId } = useParams();
  const result = useResource(useCallback(() => Promise.all([
    marketplaceService.getVendorById(vendorId), marketplaceService.getProducts({ vendorId }),
  ]), [vendorId]));
  return <Workspace title="Informasi vendor" icon="store"><Resource result={result}>{([vendor, products]) =>
    <section className="es-workspace-card"><h2>{vendor.name}</h2><p>{vendor.verificationStatus}</p><p>{vendor.description}</p>
      <Records headers={['Produk', 'Tipe', 'Mekanisme']} rows={products.items.map(product =>
        [product.id, <Link to={`/marketplace/products/${product.id}`}>{product.name}</Link>, product.transactionType, product.mechanism])} />
    </section>}</Resource></Workspace>;
}

function ListForm({ list, pending, submit }) {
  return <form className="es-workspace-form" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const budget = data.get('budget');
    submit({ eventName: data.get('name'), organization: data.get('organization') || null,
      eventDate: data.get('date') || null, location: data.get('location') || null, budgetIdr: budget === '' ? null : Number(budget) });
  }}>
    <label>Nama acara<input name="name" defaultValue={list?.eventName} required /></label>
    <label>Organisasi<input name="organization" defaultValue={list?.organization} /></label>
    <label>Tanggal acara<input name="date" type="date" defaultValue={list?.eventDate} /></label>
    <label>Lokasi<input name="location" defaultValue={list?.location} /></label>
    <label>Anggaran (IDR)<input name="budget" type="number" step="1" min="0" defaultValue={list?.budgetIdr} /></label>
    <button disabled={pending}>{list ? 'Simpan perubahan' : 'Buat daftar'}</button>
  </form>;
}

export function ProcurementDirectory() {
  const [page, setPage] = useState(1);
  const result = useResource(useCallback(() => paged(listsPath, page), [page]));
  const mutation = useMutation();
  const navigate = useNavigate();
  return <Workspace title="Daftar pengadaan" icon="orders">
    <div className="es-workspace-card"><h2>Pengadaan baru</h2><RequestError error={mutation.error} />
      <ListForm pending={mutation.pending} submit={body => mutation.run(
        () => write(listsPath, 'POST', body),
        list => navigate(`/marketplace/procurement/${list.id}`),
      )} />
    </div>
    <Resource result={result}>{data => <>
      <Records headers={['Acara', 'Tanggal', 'Status']} rows={data.items.map(list =>
        [list.id, <Link to={`/marketplace/procurement/${list.id}`}>{list.eventName}</Link>, list.eventDate, list.status])} />
      <PageControls pagination={data.pagination} setPage={setPage} />
    </>}</Resource>
  </Workspace>;
}

function ProcurementItem({ item, path, editable, reload }) {
  const [editing, setEditing] = useState(false);
  const product = useResource(useCallback(() => marketplaceService.getProductById(item.productId), [item.productId]));
  const mutation = useMutation();
  const itemPath = `${path}/items/${item.id}`;
  return <section className="es-workspace-card">
    <h3>{product.data?.name ?? `Produk #${item.productId}`}</h3>
    <p>{item.qty} · Estimasi harga satuan {money(item.estimatedUnitPrice)}</p>
    {item.rentalStartDate && <p>{item.rentalStartDate} – {item.rentalEndDate}</p>}
    {item.serviceScheduledAt && <p>{item.serviceScheduledAt}</p>}
    <RequestError error={mutation.error} />
    {editable && <div className="es-workspace-actions">
      <button disabled={!product.data || mutation.pending} onClick={() => setEditing(value => !value)}>{editing ? 'Tutup' : 'Ubah item'}</button>
      <button disabled={mutation.pending} onClick={() => {
        if (window.confirm('Hapus item ini?')) mutation.run(() => write(itemPath, 'DELETE'), reload, reload);
      }}>Hapus</button>
    </div>}
    {product.error && <p role="status">Detail produk saat ini tidak tersedia.</p>}
    {editing && product.data && <form className="es-workspace-form" onSubmit={event => {
      event.preventDefault();
      const body = itemBody(event.currentTarget, product.data.transactionType);
      mutation.run(() => write(itemPath, 'PATCH', body), reload, reload);
    }}><ItemFields product={product.data} item={item} /><button disabled={mutation.pending}>Simpan item</button></form>}
  </section>;
}

export function ProcurementDetail() {
  const { listId } = useParams();
  const path = `${listsPath}/${encodeURIComponent(listId)}`;
  const result = useResource(useCallback(() => authenticated(path), [path]));
  const mutation = useMutation();
  const [checkout, setCheckout] = useState(null);
  return <Workspace title="Pengadaan dan checkout" icon="orders">
    <RequestError error={mutation.error} />
    {checkout && <section className="es-workspace-card" role="status"><h2>Pesanan dibuat per vendor</h2>
      <ul>{checkout.orders.map(order => <li key={order.id}>
        <Link to={`/marketplace/orders/${order.id}`}>{order.code}</Link> · Vendor #{order.vendorId} · {order.status} · {money(order.totalIdr)}
      </li>)}</ul></section>}
    <Resource result={result}>{list => {
      const editable = list.status === 'DRAFT';
      return <>
        <section className="es-workspace-card"><h2>{list.eventName}</h2><p>{list.status}</p>
          {editable ? <ListForm list={list} pending={mutation.pending} submit={body =>
            mutation.run(() => write(path, 'PATCH', body), result.reload, result.reload)} /> :
            <Link to="/marketplace/orders">Lihat pesanan tersimpan</Link>}
        </section>
        <div className="es-workspace-grid">{list.items.map(item =>
          <ProcurementItem key={item.id} item={item} path={path} editable={editable} reload={result.reload} />)}</div>
        {editable && <div className="es-workspace-card"><Link to="/marketplace">Tambah produk dari katalog</Link>
          <div className="es-workspace-actions"><button disabled={!list.items.length || mutation.pending} onClick={() => {
            if (window.confirm('Checkout dan buat pesanan per vendor?')) mutation.run(
              () => write(`${path}/checkout`, 'POST', {}), data => { setCheckout(data); result.reload(); }, result.reload,
            );
          }}>Checkout</button></div>
        </div>}
      </>;
    }}</Resource>
  </Workspace>;
}
