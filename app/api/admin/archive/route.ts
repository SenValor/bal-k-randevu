import { NextRequest, NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// Firestore'da admin belgesi olmayan ana hesaplar (firestore.rules ile aynı liste)
const BOOTSTRAP_ADMINS = ['baliksefasi33@admin.com', 'bukre@akturk.com'];

type Caller = { email: string; name: string };

/**
 * Arşiv yetkisi: aktif admin + canArchive !== false.
 * Yetki yoksa null döner.
 */
async function verifyArchiveAccess(req: NextRequest): Promise<Caller | null> {
  const authHeader = req.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(authHeader.slice(7));
    const email = decoded.email ?? '';
    if (!email) return null;

    const snap = await adminDb.collection('admins').doc(email).get();
    if (snap.exists) {
      const data = snap.data()!;
      if (data.active !== true) return null;
      if (data.canArchive === false) return null;
      return { email, name: data.name ?? email };
    }
    if (BOOTSTRAP_ADMINS.includes(email)) return { email, name: email };
    return null;
  } catch {
    return null;
  }
}

// POST { month: 'YYYY-MM' } → o ayın rezervasyonları
export async function POST(req: NextRequest) {
  const caller = await verifyArchiveAccess(req);
  if (!caller) {
    return NextResponse.json({ success: false, error: 'Arşiv erişim yetkiniz yok.' }, { status: 403 });
  }

  try {
    const { month } = await req.json();
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return NextResponse.json({ success: false, error: 'Geçersiz ay' }, { status: 400 });
    }

    const [year, m] = month.split('-').map(Number);
    const lastDay = new Date(year, m, 0).getDate();
    const startDate = `${month}-01`;
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;

    const snap = await adminDb
      .collection('reservations')
      .where('date', '>=', startDate)
      .where('date', '<=', endDate)
      .get();

    const reservations = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    // Kişisel veri dışa aktarımı — sunucu tarafında kayıt altına al
    await adminDb.collection('adminLogs').add({
      adminEmail: caller.email,
      adminName: caller.name,
      action: 'archive_viewed',
      targetId: null,
      reservationNumber: null,
      details: { month, count: reservations.length },
      timestamp: FieldValue.serverTimestamp(),
    });

    return NextResponse.json({ success: true, reservations });
  } catch (err) {
    console.error('archive error:', err);
    return NextResponse.json({ success: false, error: 'Sunucu hatası' }, { status: 500 });
  }
}
