import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { authenticated, money, paged, wibTimestamp, write } from '../../api/workspace.js';
import { PageControls, Records, RequestError, Resource, Workspace, useMutation, useResource } from './components/Workspace.jsx';

const vendorActions = { PENDING: ['CONFIRMED', 'REJECTED'], CONFIRMED: ['PROCESSING'], PROCESSING: ['COMPLETED'] };
const studentActions = { PENDING: ['CANCELLED'], WAITING_QUOTE: ['CANCELLED'] };
const labels = { CONFIRMED: 'Konfirmasi', REJECTED: 'Tolak pesanan', PROCESSING: 'Mulai proses', COMPLETED: 'Selesaikan', CANCELLED: 'Batalkan' };

function backendPath(role) {
  return role === 'STUDENT' ? '/orders' : `/${role.toLowerCase()}/orders`;
}

export function OrderDirectory({ role, rfq = false }) {
  const [page, setPage] = useState(1);
  const path = backendPath(role);
  const root = role === 'STUDENT' ? '/marketplace/orders' : path;
  const result = useResource(useCallback(() => paged(path, page), [path, page]));
  return <Workspace title={rfq ? 'RFQ & Quotations' : 'Pesanan'} icon="orders">
    {rfq && <p>Pesanan menunggu penawaran pada halaman ini. Untuk riwayat lengkap, buka Orders.</p>}
    <Resource result={result}>{data => <>
      <Records headers={['Pesanan', 'Vendor', 'Status', 'Total', 'Dibuat']} rows={data.items
        .filter(order => !rfq || order.status === 'WAITING_QUOTE')
        .map(order => [order.id, <Link to={`${root}/${order.id}`}>{order.code}</Link>,
          order.vendorId, order.status, money(order.totalIdr), order.createdAt])} />
      <PageControls pagination={data.pagination} setPage={setPage} />
    </>}</Resource>
  </Workspace>;
}

async function loadOrder(path, role) {
  const order = await authenticated(path);
  const quotes = role === 'ADMIN' ? [] : await authenticated(`${path}/quotations`);
  let review;
  if (role === 'STUDENT' && order.status === 'COMPLETED') {
    review = await authenticated(`${path}/review`).catch(error => {
      if (error.code === 'REVIEW_NOT_FOUND') return null;
      throw error;
    });
  }
  return { order, quotes, review };
}

export function OrderDetail({ role }) {
  const { orderId } = useParams();
  const path = `${backendPath(role)}/${encodeURIComponent(orderId)}`;
  const result = useResource(useCallback(() => loadOrder(path, role), [path, role]));
  const mutation = useMutation();
  const mutate = (suffix, method, body) => mutation.run(
    () => write(path + suffix, method, body), result.reload, result.reload,
  );
  return <Workspace title={`Pesanan #${orderId}`} icon="orders">
    <RequestError error={mutation.error} />
    <Resource result={result}>{({ order, quotes, review }) => {
      const actions = (role === 'VENDOR' ? vendorActions : role === 'STUDENT' ? studentActions : {})[order.status] ?? [];
      const unpriced = order.items.filter(item => item.mechanism === 'RFQ' && item.unitPrice === null);
      return <>
        <section className="es-workspace-card">
          <h2>{order.code}</h2><p>{order.status} · Vendor #{order.vendorId} · {money(order.totalIdr)}</p>
          <div className="es-workspace-actions">{actions.map(status =>
            <button key={status} disabled={mutation.pending} onClick={() => {
              if (window.confirm(`${labels[status]}?`)) mutate('/status', 'PATCH', { status });
            }}>{labels[status]}</button>)}</div>
        </section>
        <Records headers={['Produk', 'Qty', 'Jadwal', 'Harga satuan', 'Subtotal', 'Status stok']} rows={order.items.map(item =>
          [item.id, item.productName, `${item.qty} ${item.unit}`,
            item.serviceScheduledAt ?? (item.rentalStartDate && `${item.rentalStartDate} – ${item.rentalEndDate}`),
            money(item.unitPrice), money(item.subtotal), item.stockState])} />
        {role !== 'ADMIN' && (quotes.length > 0 || unpriced.length > 0) && <section className="es-workspace-card">
          <h2>Penawaran</h2>
          <Records headers={['Item', 'Harga satuan', 'Kedaluwarsa', 'Status', 'Aksi']} rows={quotes.map(quote => {
            const offered = role === 'STUDENT' && order.status === 'WAITING_QUOTE' &&
              quote.status === 'OFFERED' && Date.parse(quote.expiresAt) > Date.now();
            return [quote.id, order.items.find(item => item.id === quote.orderItemId)?.productName,
              money(quote.unitPrice), quote.expiresAt, quote.status, offered && <div className="es-workspace-actions">
                <button disabled={mutation.pending} onClick={() => mutate('/quotations/accept', 'POST', { quotationId: quote.id })}>Terima</button>
                <button disabled={mutation.pending} onClick={() => mutate('/quotations/reject', 'POST', { quotationId: quote.id })}>Tolak</button>
              </div>];
          })} />
          {role === 'VENDOR' && order.status === 'WAITING_QUOTE' && unpriced.length > 0 &&
            <form className="es-workspace-form" onSubmit={event => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              mutate('/quotations', 'POST', { orderItemId: Number(data.get('item')), unitPrice: Number(data.get('price')),
                expiresAt: wibTimestamp(data.get('expires')) });
            }}>
              <label>Item RFQ<select name="item">{unpriced.map(item => <option key={item.id} value={item.id}>{item.productName}</option>)}</select></label>
              <label>Harga satuan (IDR)<input name="price" type="number" min="0" step="1" required /></label>
              <label>Berlaku sampai (WIB)<input name="expires" type="datetime-local" required /></label>
              <button disabled={mutation.pending}>Kirim penawaran</button>
            </form>}
        </section>}
        <section className="es-workspace-card">
          <h2>Riwayat status</h2>
          <ol>{order.history.map(event => <li key={event.id}>{event.status} · {event.changedAt}</li>)}</ol>
        </section>
        {review !== undefined && <section className="es-workspace-card"><h2>Ulasan</h2>
          {review ? <p>{review.rating}/5 · {review.comment}</p> :
            <form className="es-workspace-form" onSubmit={event => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              mutate('/review', 'POST', { rating: Number(data.get('rating')), comment: data.get('comment') || null });
            }}>
              <label>Rating<select name="rating" defaultValue="5">{[1, 2, 3, 4, 5].map(rating => <option key={rating}>{rating}</option>)}</select></label>
              <label>Komentar<textarea name="comment" maxLength="1000" /></label>
              <button disabled={mutation.pending}>Kirim ulasan</button>
            </form>}
        </section>}
      </>;
    }}</Resource>
  </Workspace>;
}

export function VendorReviews() {
  const [page, setPage] = useState(1);
  const result = useResource(useCallback(() => paged('/vendor/reviews', page), [page]));
  return <Workspace title="Ulasan pelanggan" icon="reviews"><Resource result={result}>{data => <>
    <p>{data.reviewCount} ulasan · Rata-rata {data.averageRating ?? '—'}</p>
    <Records headers={['Pesanan', 'Rating', 'Komentar', 'Tanggal']} rows={data.items.map(review =>
      [review.id, <Link to={`/vendor/orders/${review.orderId}`}>#{review.orderId}</Link>, review.rating, review.comment, review.createdAt])} />
    <PageControls pagination={data.pagination} setPage={setPage} />
  </>}</Resource></Workspace>;
}
