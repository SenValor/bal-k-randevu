'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Calendar,
  Search,
  Filter,
  CheckCircle,
  XCircle,
  Clock,
  Ship,
  User,
  Mail,
  Phone,
  MapPin,
  Loader2,
  ArrowLeft,
  Download,
  Plus,
  MessageCircle,
  Send,
  Trash2,
  Archive,
  AlertTriangle
} from 'lucide-react';
import { collection, query, getDocs, doc, updateDoc, orderBy, deleteDoc, where, writeBatch } from 'firebase/firestore';
import { db, auth } from '@/lib/firebaseClient';
import { Reservation } from '@/lib/reservationHelpers';
import { useRouter } from 'next/navigation';
import { getTimeSlotsForDate, sortBoats } from '@/lib/boatHelpers';
import { useAdmin } from '@/context/AdminContext';

export default function AdminReservationsPage() {
  const router = useRouter();
  const { logAction, adminName, canArchive } = useAdmin();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [filteredReservations, setFilteredReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [specificDate, setSpecificDate] = useState<string>('');
  const [boatFilter, setBoatFilter] = useState<string>('all');
  const [timeSlotFilter, setTimeSlotFilter] = useState<string>('all');
  const [boats, setBoats] = useState<any[]>([]);
  const [availableTimeSlotsForFilter, setAvailableTimeSlotsForFilter] = useState<any[]>([]);
  // Performans: Geçmiş rezervasyonları varsayılan olarak gösterme
  const [showAllHistory, setShowAllHistory] = useState(false);
  
  // Toplu Onay
  const [selectedReservations, setSelectedReservations] = useState<string[]>([]);
  const [bulkApproving, setBulkApproving] = useState(false);
  
  // Export Modal
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportDate, setExportDate] = useState<string>('');
  const [exportBoat, setExportBoat] = useState<string>('all');
  const [exportTimeSlots, setExportTimeSlots] = useState<string[]>([]);
  const [availableTimeSlots, setAvailableTimeSlots] = useState<any[]>([]);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  
  // Archive Modal
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archiveMonth, setArchiveMonth] = useState(''); // 'YYYY-MM'
  const [archiving, setArchiving] = useState(false);
  const [archivePreview, setArchivePreview] = useState<{ count: number; docs: Reservation[] } | null>(null);

  // Geçmiş 24 ayı listele (en yeni başta)
  const pastMonths: { key: string; label: string }[] = (() => {
    const now = new Date();
    const months = [];
    const TR_MONTHS = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
    for (let i = 1; i <= 24; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.push({ key, label: `${TR_MONTHS[d.getMonth()]} ${d.getFullYear()}` });
    }
    return months;
  })();

  // Edit Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingReservation, setEditingReservation] = useState<Reservation | null>(null);
  const [editPeopleCount, setEditPeopleCount] = useState(0);
  const [editSelectedSeats, setEditSelectedSeats] = useState<number[]>([]);
  const [editOccupiedSeats, setEditOccupiedSeats] = useState<number[]>([]);
  const [editPhoneNumber, setEditPhoneNumber] = useState('');
  const [editUserName, setEditUserName] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  useEffect(() => {
    fetchReservations();
    fetchBoats();
  }, [showAllHistory]);

  useEffect(() => {
    filterReservations();
  }, [searchTerm, statusFilter, specificDate, boatFilter, timeSlotFilter, reservations]);

  // Tekne seçildiğinde saat dilimlerini güncelle
  useEffect(() => {
    // Seçilen tarih için doğru saat dilimlerini döndürür (scheduledTimeSlots öncelikli)
    const getEffectiveSlots = (boat: any): any[] => {
      const dateToUse = specificDate || new Date().toISOString().split('T')[0];
      return getTimeSlotsForDate(
        boat.scheduledTimeSlots,
        boat.timeSlots || [],
        dateToUse
      );
    };

    if (boatFilter !== 'all') {
      const selectedBoat = boats.find(b => b.id === boatFilter);
      if (selectedBoat) {
        const effectiveSlots = getEffectiveSlots(selectedBoat);
        setAvailableTimeSlotsForFilter(effectiveSlots.length > 0 ? effectiveSlots : []);
      } else {
        setAvailableTimeSlotsForFilter([]);
      }
    } else {
      // Tüm tekneler seçiliyse, tüm saat dilimlerini topla
      const allTimeSlots: any[] = [];
      boats.forEach(boat => {
        const effectiveSlots = getEffectiveSlots(boat);
        effectiveSlots.forEach((slot: any) => {
          const slotKey = `${slot.start}-${slot.end}`;
          if (!allTimeSlots.find(s => `${s.start}-${s.end}` === slotKey)) {
            allTimeSlots.push(slot);
          }
        });
      });
      setAvailableTimeSlotsForFilter(allTimeSlots);
    }
    // Tekne veya tarih değiştiğinde saat filtresini sıfırla
    setTimeSlotFilter('all');
  }, [boatFilter, boats, specificDate]);

  const fetchBoats = async () => {
    try {
      const snapshot = await getDocs(collection(db, 'boats'));
      const boatsList: any[] = [];
      snapshot.forEach((doc) => {
        boatsList.push({ id: doc.id, ...doc.data() });
      });
      setBoats(sortBoats(boatsList));
    } catch (error) {
    }
  };

  const fetchReservations = async () => {
    setLoading(true);
    try {
      let q;
      
      if (showAllHistory) {
        // Tüm geçmişi getir (Yavaş olabilir)
        q = query(collection(db, 'reservations'));
      } else {
        // Sadece son 30 günü ve geleceği getir (Hızlı)
        const date = new Date();
        date.setDate(date.getDate() - 30);
        // Tarih formatı YYYY-MM-DD string olarak tutuluyor
        const dateStr = date.toISOString().split('T')[0];
        q = query(collection(db, 'reservations'), where('date', '>=', dateStr));
      }

      const snapshot = await getDocs(q);
      const reservationsList: Reservation[] = [];

      snapshot.forEach((doc) => {
        reservationsList.push({
          id: doc.id,
          ...doc.data(),
        } as Reservation);
      });

      // Oluşturulma tarihine göre sırala (en yeni önce)
      // Client-side sıralama devam edebilir çünkü veri seti artık daha küçük
      reservationsList.sort((a, b) => {
        const dateA = a.createdAt ? new Date(a.createdAt) : new Date(a.date);
        const dateB = b.createdAt ? new Date(b.createdAt) : new Date(b.date);
        return dateB.getTime() - dateA.getTime();
      });


      setReservations(reservationsList);
    } catch (error) {
    } finally {
      setLoading(false);
    }
  };

  const filterReservations = () => {
    let filtered = [...reservations];

    // Arama filtresi
    if (searchTerm) {
      filtered = filtered.filter(
        (res) =>
          (res.userName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
          (res.userEmail || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
          (res.boatName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
          (res.tourName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
          (res.userPhone || '').includes(searchTerm) ||
          (res.reservationNumber || '').toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    // Durum filtresi
    if (statusFilter !== 'all') {
      filtered = filtered.filter((res) => res.status === statusFilter);
    }

    // Tekne filtresi
    if (boatFilter !== 'all') {
      filtered = filtered.filter((res) => res.boatId === boatFilter);
    }

    // Saat dilimi filtresi
    if (timeSlotFilter !== 'all') {
      
      filtered = filtered.filter((res) => {
        const timeSlotDisplay = res.timeSlotDisplay || '';
        
        // Filtredeki saat aralığını normalize et (13:00-19:00)
        const filterTime = timeSlotFilter.replace(/\s/g, '');
        
        
        // timeSlotDisplay'den saat aralığını çıkar - birden fazla format dene
        // Format 1: "Öğle Turu (13:00 - 19:00)"
        const match1 = timeSlotDisplay.match(/\((\d{2}:\d{2}\s*-\s*\d{2}:\d{2})\)/);
        if (match1) {
          const displayTime = match1[1].replace(/\s/g, '');
          if (displayTime === filterTime) return true;
        }
        
        // Format 2: "13:00 - 19:00" (direkt saat)
        const match2 = timeSlotDisplay.match(/^(\d{2}:\d{2}\s*-\s*\d{2}:\d{2})$/);
        if (match2) {
          const displayTime = match2[1].replace(/\s/g, '');
          if (displayTime === filterTime) return true;
        }
        
        // Format 3: timeSlotDisplay içinde herhangi bir yerde saat aralığı
        const match3 = timeSlotDisplay.match(/(\d{2}:\d{2}\s*-\s*\d{2}:\d{2})/);
        if (match3) {
          const displayTime = match3[1].replace(/\s/g, '');
          if (displayTime === filterTime) return true;
        }
        
        // timeSlotId ile de kontrol et (index bazlı eşleşme için)
        // Seçilen saat diliminin index'ini bul
        const selectedSlotIndex = availableTimeSlotsForFilter.findIndex(
          slot => `${slot.start}-${slot.end}` === timeSlotFilter
        );
        
        if (selectedSlotIndex >= 0) {
          // timeSlotId string index olabilir ("0", "1", "2")
          if (res.timeSlotId === selectedSlotIndex.toString()) return true;
          if (res.timeSlotId === `${selectedSlotIndex}`) return true;
        }
        
        return false;
      });
      
    }

    // Spesifik tarih filtresi (date picker)
    if (specificDate) {
      filtered = filtered.filter((res) => {
        let resDate = res.date;
        // ISO timestamp ise sadece tarih kısmını al
        if (typeof resDate === 'string' && resDate.includes('T')) {
          resDate = resDate.split('T')[0];
        }
        return resDate === specificDate;
      });
    }

    // Genel tarih filtresi kaldırıldı - sadece spesifik tarih kullanılıyor

    setFilteredReservations(filtered);
  };

  const updateReservationStatus = async (id: string, newStatus: 'pending' | 'confirmed' | 'cancelled') => {
    try {
      const reservation = reservations.find(r => r.id === id);
      const prevStatus = reservation?.status;
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'reservations', id), {
        status: newStatus,
        updatedAt: now,
        statusUpdatedByName: adminName,
        statusUpdatedAt: now,
      });

      const action = newStatus === 'confirmed' ? 'reservation_approved' : 'reservation_cancelled';
      await logAction(action, {
        targetId: id,
        reservationNumber: reservation?.reservationNumber,
        extra: { prevStatus, newStatus },
      });

      // Yerel state'i güncelle
      setReservations(reservations.map(r =>
        r.id === id ? { ...r, status: newStatus, statusUpdatedByName: adminName, statusUpdatedAt: now } as any : r
      ));
      setFilteredReservations(filteredReservations.map(r =>
        r.id === id ? { ...r, status: newStatus, statusUpdatedByName: adminName, statusUpdatedAt: now } as any : r
      ));
    } catch (error) {
      alert('Durum güncellenirken bir hata oluştu');
    }
  };

  // Toplu onay fonksiyonu
  const handleBulkApprove = async () => {
    if (selectedReservations.length === 0) {
      alert('Lütfen en az bir rezervasyon seçin');
      return;
    }

    const confirmMsg = `${selectedReservations.length} rezervasyonu onaylamak istediğinize emin misiniz?`;
    if (!confirm(confirmMsg)) return;

    setBulkApproving(true);
    
    try {
      // Tüm seçili rezervasyonları onayla
      const bulkNow = new Date().toISOString();
      const promises = selectedReservations.map(id =>
        updateDoc(doc(db, 'reservations', id), {
          status: 'confirmed',
          updatedAt: bulkNow,
          statusUpdatedByName: adminName,
          statusUpdatedAt: bulkNow,
        })
      );

      await Promise.all(promises);

      const numbers = reservations
        .filter(r => selectedReservations.includes(r.id))
        .map(r => r.reservationNumber)
        .filter(Boolean);
      await logAction('bulk_approved', {
        extra: { count: selectedReservations.length, reservationNumbers: numbers },
      });

      // Yerel state'i güncelle
      setReservations(reservations.map(r =>
        selectedReservations.includes(r.id) ? { ...r, status: 'confirmed', statusUpdatedByName: adminName, statusUpdatedAt: bulkNow } as any : r
      ));
      setFilteredReservations(filteredReservations.map(r =>
        selectedReservations.includes(r.id) ? { ...r, status: 'confirmed', statusUpdatedByName: adminName, statusUpdatedAt: bulkNow } as any : r
      ));

      // Seçimi temizle
      setSelectedReservations([]);
      alert(`${selectedReservations.length} rezervasyon başarıyla onaylandı!`);
    } catch (error) {
      alert('Toplu onay sırasında bir hata oluştu');
    } finally {
      setBulkApproving(false);
    }
  };

  // Checkbox toggle
  const toggleReservationSelection = (id: string) => {
    setSelectedReservations(prev => 
      prev.includes(id) 
        ? prev.filter(resId => resId !== id)
        : [...prev, id]
    );
  };

  // Rezervasyon silme
  const handleDeleteReservation = async (id: string, reservationNumber: string) => {
    if (!confirm(`${reservationNumber} numaralı rezervasyonu kalıcı olarak silmek istediğinize emin misiniz?\n\nBu işlem geri alınamaz!`)) {
      return;
    }

    try {
      await deleteDoc(doc(db, 'reservations', id));
      await logAction('reservation_deleted', { targetId: id, reservationNumber });

      // Yerel state'ten kaldır
      setReservations(prev => prev.filter(r => r.id !== id));
      setFilteredReservations(prev => prev.filter(r => r.id !== id));

      alert('✅ Rezervasyon başarıyla silindi.');
    } catch (error) {
      alert('❌ Rezervasyon silinirken bir hata oluştu.');
    }
  };

  // Aylık arşiv: seçilen ayın tüm rezervasyonlarını Firestore'dan çek
  const loadArchivePreview = async () => {
    if (!canArchive || !archiveMonth) return;
    setArchiving(true);
    setArchivePreview(null);
    try {
      // Sunucu üzerinden: arşiv yetkisi (canArchive) API'de doğrulanır
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Oturum bulunamadı.');
      const res = await fetch('/api/admin/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ month: archiveMonth }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error ?? 'Veriler alınamadı.');
      const docs: Reservation[] = data.reservations;
      setArchivePreview({ count: docs.length, docs });
    } catch (err: any) {
      alert(`❌ ${err.message ?? 'Veriler alınamadı.'}`);
    } finally {
      setArchiving(false);
    }
  };

  // CSV olarak indir (UTF-8 BOM → Excel Türkçe açar)
  const handleArchiveDownloadCSV = () => {
    if (!canArchive || !archivePreview) return;
    const toAsciiSafe = (s: any) => String(s ?? '').replace(/"/g, '""');
    const headers = [
      'Rezervasyon No', 'Ad Soyad', 'Telefon', 'E-posta',
      'Tekne', 'Tur', 'Tarih', 'Saat Dilimi',
      'Koltuklar', 'Kişi Sayısı', 'Toplam Fiyat', 'Durum', 'Oluşturulma'
    ];
    const rows = archivePreview.docs.map(r => [
      toAsciiSafe(r.reservationNumber),
      toAsciiSafe(r.userName),
      toAsciiSafe((r as any).userPhone),
      toAsciiSafe(r.userEmail),
      toAsciiSafe(r.boatName),
      toAsciiSafe(r.tourName),
      toAsciiSafe(r.date),
      toAsciiSafe(r.timeSlotDisplay),
      toAsciiSafe((r.selectedSeats || []).join(' ')),
      toAsciiSafe(r.totalPeople),
      toAsciiSafe(r.totalPrice),
      toAsciiSafe(r.status),
      toAsciiSafe(r.createdAt),
    ]);
    const csv =
      '﻿' +
      [headers, ...rows].map(row => row.map(c => `"${c}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Rezervasyonlar_${archiveMonth}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  // Seçilen aydaki tüm rezervasyonları Firestore'dan sil (batch, 500'er)
  const handleArchiveDelete = async () => {
    if (!canArchive || !archivePreview || archivePreview.docs.length === 0) return;
    const [year, month] = archiveMonth.split('-');
    const monthNames = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
    const monthLabel = `${monthNames[parseInt(month) - 1]} ${year}`;

    const confirmed = window.confirm(
      `⚠️ ${monthLabel} ayındaki ${archivePreview.count} rezervasyonu kalıcı olarak silmek istediğinize emin misiniz?\n\nBu işlem GERİ ALINAMAZ! CSV'yi indirdiğinizden emin olun.`
    );
    if (!confirmed) return;

    const doubleCheck = window.confirm(
      `Son onay: ${archivePreview.count} kayıt silinecek. Devam edilsin mi?`
    );
    if (!doubleCheck) return;

    setArchiving(true);
    try {
      const chunkSize = 500;
      for (let i = 0; i < archivePreview.docs.length; i += chunkSize) {
        const batch = writeBatch(db);
        archivePreview.docs.slice(i, i + chunkSize).forEach(r => {
          batch.delete(doc(db, 'reservations', r.id));
        });
        await batch.commit();
      }
      await logAction('archive_deleted', {
        extra: { month: archiveMonth, count: archivePreview.count },
      });
      alert(`✅ ${archivePreview.count} rezervasyon başarıyla silindi.`);
      setShowArchiveModal(false);
      setArchivePreview(null);
      setArchiveMonth('');
      // Listeyi yenile
      fetchReservations();
    } catch (err) {
      alert('❌ Silme işlemi sırasında hata oluştu.');
    } finally {
      setArchiving(false);
    }
  };

  // Rezervasyon düzenleme modal'ını aç
  const openEditModal = (reservation: Reservation) => {
    setEditingReservation(reservation);
    setEditPeopleCount(reservation.totalPeople || 0);
    setEditSelectedSeats(reservation.selectedSeats || []);
    setEditPhoneNumber((reservation as any).userPhone || '');
    setEditUserName(reservation.userName || '');
    
    // Aynı tekne, tarih ve saat dilimindeki diğer rezervasyonların koltukları
    const occupiedSeats: number[] = [];
    reservations.forEach(r => {
      // Kendisi hariç, aynı tekne/tarih/saat ve aktif rezervasyonlar
      if (
        r.id !== reservation.id &&
        r.boatId === reservation.boatId &&
        r.date === reservation.date &&
        r.timeSlotId === reservation.timeSlotId &&
        (r.status === 'confirmed' || r.status === 'pending')
      ) {
        if (r.selectedSeats && Array.isArray(r.selectedSeats)) {
          occupiedSeats.push(...r.selectedSeats);
        }
      }
    });
    
    setEditOccupiedSeats([...new Set(occupiedSeats)]); // Tekrarları kaldır
    setShowEditModal(true);
  };

  // Koltuk seçimini toggle et
  const toggleSeatSelection = (seatId: number) => {
    // Dolu koltuk ise seçilemesin
    if (editOccupiedSeats.includes(seatId)) {
      alert('Bu koltuk başka bir rezervasyonda kullanılıyor!');
      return;
    }
    
    setEditSelectedSeats(prev => 
      prev.includes(seatId) 
        ? prev.filter(id => id !== seatId)
        : [...prev, seatId]
    );
  };

  // Düzenlemeyi kaydet
  const handleSaveEdit = async () => {
    if (!editingReservation) return;

    // Kişi sayısı ve koltuk sayısı eşleşmeli
    if (editSelectedSeats.length !== editPeopleCount) {
      alert(`Lütfen ${editPeopleCount} kişi için ${editPeopleCount} koltuk seçin!`);
      return;
    }

    // Telefon numarası kontrolü
    if (!editPhoneNumber.trim()) {
      alert('Lütfen telefon numarası girin!');
      return;
    }

    setEditSaving(true);
    try {
      await updateDoc(doc(db, 'reservations', editingReservation.id), {
        userName: editUserName.trim(),
        totalPeople: editPeopleCount,
        selectedSeats: editSelectedSeats,
        userPhone: editPhoneNumber.trim(),
        updatedAt: new Date().toISOString(),
      });

      await logAction('reservation_edited', {
        targetId: editingReservation.id,
        reservationNumber: editingReservation.reservationNumber,
        extra: {
          prevUserName: editingReservation.userName,
          newUserName: editUserName.trim(),
          prevPeople: editingReservation.totalPeople,
          newPeople: editPeopleCount,
          prevPhone: editingReservation.userPhone,
          newPhone: editPhoneNumber.trim(),
        },
      });

      // Yerel state'i güncelle
      setReservations(prev => prev.map(r =>
        r.id === editingReservation.id
          ? { ...r, userName: editUserName.trim(), totalPeople: editPeopleCount, selectedSeats: editSelectedSeats, userPhone: editPhoneNumber.trim() } as any
          : r
      ));
      setFilteredReservations(prev => prev.map(r =>
        r.id === editingReservation.id
          ? { ...r, userName: editUserName.trim(), totalPeople: editPeopleCount, selectedSeats: editSelectedSeats, userPhone: editPhoneNumber.trim() } as any
          : r
      ));

      alert('✅ Rezervasyon başarıyla güncellendi!');
      setShowEditModal(false);
      setEditingReservation(null);
    } catch (error) {
      alert('❌ Rezervasyon güncellenirken bir hata oluştu.');
    } finally {
      setEditSaving(false);
    }
  };

  // Tümünü seç/kaldır
  const toggleSelectAll = () => {
    if (selectedReservations.length === filteredReservations.filter(r => r.status === 'pending').length) {
      setSelectedReservations([]);
    } else {
      setSelectedReservations(filteredReservations.filter(r => r.status === 'pending').map(r => r.id));
    }
  };

  // Tarihi Türkçe formatla
  const formatDateTurkish = (dateStr: string): string => {
    if (!dateStr) return "";
    
    try {
      const date = new Date(dateStr);
      const months = [
        "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
        "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"
      ];
      
      const day = date.getDate();
      const month = months[date.getMonth()];
      const year = date.getFullYear();
      
      return `${day} ${month} ${year}`;
    } catch (error) {
      return dateStr;
    }
  };

  // Telefon numarasını formatla
  const formatPhoneForWhatsApp = (phone: string): string => {
    if (!phone) return "";
    if (phone.trim().startsWith("+")) return phone.replace(/\D/g, "");
    const cleaned = phone.replace(/\D/g, "");
    if (cleaned.startsWith("90")) return cleaned;
    if (cleaned.startsWith("0")) return "90" + cleaned.substring(1);
    if (cleaned.length === 10) return "90" + cleaned;
    return cleaned;
  };

  // Gerçek zamanlı saat bilgisini al (planlı saat değişikliği desteği)
  const getRealTimeSlotDisplay = (reservation: Reservation): string => {
    // Rezervasyonun teknesini bul
    const boat = boats.find(b => b.id === reservation.boatId);
    if (!boat) {
      // Tekne bulunamazsa kayıtlı bilgiyi göster
      return reservation.timeSlotDisplay || 'Belirtilmemiş';
    }

    // Rezervasyon tarihine göre doğru saat dilimlerini al
    const timeSlots = getTimeSlotsForDate(
      boat.scheduledTimeSlots,
      boat.timeSlots || [],
      reservation.date
    );

    // timeSlotId'yi parse et (index veya start-end formatı olabilir)
    const slotIndex = parseInt(reservation.timeSlotId);
    const slot = !isNaN(slotIndex) && slotIndex >= 0 && slotIndex < timeSlots.length
      ? timeSlots[slotIndex]
      : timeSlots.find((s: any) => 
          s.id === reservation.timeSlotId || 
          `${s.start}-${s.end}` === reservation.timeSlotId
        );

    if (!slot) {
      // Slot bulunamazsa kayıtlı bilgiyi göster
      return reservation.timeSlotDisplay || 'Belirtilmemiş';
    }

    // Güncel saat bilgisini formatla
    const displayName = (slot as any).displayName || '';
    const start = (slot as any).start || '';
    const end = (slot as any).end || '';
    
    return displayName 
      ? `${displayName} (${start} - ${end})`
      : `${start} - ${end}`;
  };

  // ⚠️ Aşağıdaki iki manuel mesaj, Meta'daki onaylı şablonların BİREBİR kopyasıdır:
  //   reservation_confirmation_v2 → functions/index.js onReservationApproved
  //   reservation_cancellation    → functions/index.js onReservationCancelled
  // Meta'da şablon metni değişirse burayı da güncelleyin.
  // (Onay mesajında manuel sürüme ek olarak sonda "Katılıyorum" teyit satırı var.)

  // Akşam / Gece (yemli) turlarında yem notu — functions/index.js ile aynı kural
  const BAIT_NOTE = "⚠️ YEM TEDARİĞİ TARAFINIZA AİTTİR. KİŞİ BAŞI 1KG TAZE HAMSİ ALMANIZ GEREKMEKTEDİR.";
  const isEveningOrNightTour = (timeSlotDisplay: string): boolean => {
    if (!timeSlotDisplay) return false;
    const name = timeSlotDisplay.split("(")[0].toLocaleLowerCase("tr-TR");
    if (/akşam|aksam|gece|yemli/.test(name)) return true;
    if (/sabah|sabab|öğlen|oglen|gündüz|gunduz|çapari|capari/.test(name)) return false;
    const m = timeSlotDisplay.match(/(\d{2}):\d{2}\s*-\s*\d{2}:\d{2}/);
    if (!m) return false;
    const startHour = parseInt(m[1], 10);
    return startHour >= 19 || startHour < 6;
  };

  // WhatsApp Onay Mesajı Gönder (Manuel - WhatsApp Web)
  const sendApprovalMessage = (reservation: Reservation) => {
    if (!reservation.userPhone) {
      alert('❌ Telefon numarası bulunamadı!');
      return;
    }

    const formattedPhone = formatPhoneForWhatsApp(reservation.userPhone);
    const formattedDate = formatDateTurkish(reservation.date);
    // Saat dilimine özel konum varsa onu kullan, yoksa tekne konumunu kullan
    const locationLink = (reservation as any).timeSlotMapsLink || reservation.boatMapsLink || "";
    const timeSlot = reservation.timeSlotDisplay || getRealTimeSlotDisplay(reservation);
    const timeSlotText = isEveningOrNightTour(timeSlot) ? `${timeSlot} — ${BAIT_NOTE}` : timeSlot;
    const boat = boats.find(b => b.id === reservation.boatId);
    const responsibleName = (reservation as any).boatResponsibleName || boat?.responsibleName || "";
    const responsiblePhone = (reservation as any).boatResponsiblePhone || boat?.responsiblePhone || "";
    const seats: any[] = Array.isArray(reservation.selectedSeats) ? reservation.selectedSeats : [];
    const seatsText = seats.length > 0 ? seats.join(", ") : "-";
    const peopleCount = reservation.totalPeople || seats.length || 0;

    const message = `*Randevunuz Onaylandı*

🐟 Balık Sefası

Merhaba ${reservation.userName || "Değerli Müşterimiz"}, rezervasyonunuz onaylandı! 🎉

📅 Tarih: ${formattedDate}
🕐 Saat: ${timeSlotText}
⛵ Tekne: ${reservation.boatName || "BALIK SEFASI"}
👥 Kişi Sayısı: ${peopleCount || "-"}
💺 Koltuk No: ${seatsText}
🎫 Rezervasyon No: ${reservation.reservationNumber || "BS-XXXX"}
📍 Konum: ${locationLink || "Konum bilgisi bulunamadı"}

👤 Sorumlu: ${responsibleName || "-"}
📞 Sorumlu Tel: ${responsiblePhone || "-"}

İyi avlar dileriz ⚓
www.baliksefasi.com

Teyit etmek amacıyla yazıyorum, *Katılıyorum* şeklinde dönüş yapabilir misiniz?`;

    // WhatsApp Web'e yönlendir
    const whatsappUrl = `https://api.whatsapp.com/send?phone=${formattedPhone}&text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, '_blank');
  };

  // WhatsApp İptal Mesajı Gönder (Manuel - WhatsApp Web)
  const sendCancellationMessage = (reservation: Reservation) => {
    if (!reservation.userPhone) {
      alert('❌ Telefon numarası bulunamadı!');
      return;
    }

    const formattedPhone = formatPhoneForWhatsApp(reservation.userPhone);
    const formattedDate = formatDateTurkish(reservation.date);
    // Saat dilimine özel konum varsa onu kullan, yoksa tekne konumunu kullan
    const locationLink = (reservation as any).timeSlotMapsLink || reservation.boatMapsLink || "";
    const timeSlot = reservation.timeSlotDisplay || getRealTimeSlotDisplay(reservation);

    const message = `*Rezervasyonunuz İptal Edildi!*

🐟 Balık Sefası

Merhaba ${reservation.userName || "Değerli Müşterimiz"}, rezervasyonunuz iptal edilmiştir. ❌

📅 Tarih: ${formattedDate}
🕐 Saat: ${timeSlot}
⛵ Tekne: ${reservation.boatName || "BALIK SEFASI"}
🎫 Rezervasyon No: ${reservation.reservationNumber || "BS-XXXX"}
📍 Konum: ${locationLink || "Konum bilgisi bulunamadı"}

Üzgünüz, bir sonraki turda görüşmek dileğiyle ⚓
www.baliksefasi.com

_SORULARINIZ İÇİN: 0531 089 2537_`;

    // WhatsApp Web'e yönlendir
    const whatsappUrl = `https://api.whatsapp.com/send?phone=${formattedPhone}&text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, '_blank');
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'confirmed':
        return 'bg-green-500/10 border-green-500/50 text-green-400';
      case 'pending':
        return 'bg-yellow-500/10 border-yellow-500/50 text-yellow-400';
      case 'cancelled':
        return 'bg-red-500/10 border-red-500/50 text-red-400';
      default:
        return 'bg-white/10 border-white/50 text-white';
    }
  };

  const getStatusText = (status: string) => {
    switch (status) {
      case 'confirmed':
        return 'Onaylandı';
      case 'pending':
        return 'Beklemede';
      case 'cancelled':
        return 'İptal Edildi';
      default:
        return status;
    }
  };

  const handleExport = async () => {
    if (!exportDate) {
      alert('Lütfen bir tarih seçin');
      return;
    }

    if (exportTimeSlots.length === 0) {
      alert('Lütfen en az bir saat dilimi seçin');
      return;
    }

    // Seçilen tarihe ve tekneye göre filtrele
    let exportData = reservations.filter(r => {
      const reservationDate = r.date.split('T')[0];
      return reservationDate === exportDate;
    });

    if (exportBoat !== 'all') {
      exportData = exportData.filter(r => r.boatId === exportBoat);
    }

    // Seçilen saat dilimlerine göre filtrele
    exportData = exportData.filter(r => exportTimeSlots.includes(r.timeSlotId));

    if (exportData.length === 0) {
      alert('Seçilen tarih ve tekne için randevu bulunamadı');
      return;
    }

    // Saat dilimlerine göre grupla
    const groupedByTime = exportData.reduce((acc: any, reservation) => {
      const timeSlot = getRealTimeSlotDisplay(reservation);
      if (!acc[timeSlot]) {
        acc[timeSlot] = [];
      }
      acc[timeSlot].push(reservation);
      return acc;
    }, {});

    // PDF oluştur ve WhatsApp'a gönder
    await generatePDFAndShareWhatsApp(exportData, groupedByTime);
  };

  const generatePDFAndShareWhatsApp = async (data: Reservation[], groupedByTime: any) => {
    const activeData = data.filter(r => r.status !== 'cancelled');
    const activeGrouped: any = {};
    Object.keys(groupedByTime).forEach(key => {
      const active = groupedByTime[key].filter((r: Reservation) => r.status !== 'cancelled');
      if (active.length > 0) activeGrouped[key] = active;
    });

    if (activeData.length === 0) {
      alert('Aktif randevu bulunamadı.');
      return;
    }

    const selectedBoat = boats.find(b => b.id === exportBoat);
    const boatName = selectedBoat ? selectedBoat.name : 'Tüm Tekneler';
    const totalPeople   = activeData.reduce((s, r) => s + (r.totalPeople  || 0), 0);
    const totalAdults   = activeData.reduce((s, r) => s + (r.adultCount   || 0), 0);
    const totalChildren = activeData.reduce((s, r) => s + (r.childCount   || 0), 0);

    const formattedDate = new Date(exportDate + 'T12:00:00').toLocaleDateString('tr-TR', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
    const generatedAt = new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
    const fileName = `Randevu_${boatName.replace(/\s+/g, '_')}_${exportDate}.pdf`;

    // Türkçe karakter → ASCII (jsPDF built-in font uyumluluğu)
    const tr = (s: any) => String(s ?? '')
      .replace(/ş/g,'s').replace(/Ş/g,'S')
      .replace(/ğ/g,'g').replace(/Ğ/g,'G')
      .replace(/ı/g,'i').replace(/İ/g,'I')
      .replace(/ü/g,'u').replace(/Ü/g,'U')
      .replace(/ö/g,'o').replace(/Ö/g,'O')
      .replace(/ç/g,'c').replace(/Ç/g,'C');

    const cap = (s: string) => tr(s).split(' ')
      .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');

    setIsGeneratingPDF(true);
    await new Promise(resolve => setTimeout(resolve, 50));

    try {
      const { default: jsPDF } = await import('jspdf');
      const pdf = new jsPDF('p', 'mm', 'a4');

      const W = 210;
      const M = 10;           // margin
      const CW = W - M * 2;   // content width = 190mm
      let y = M;

      const nextPage = (need: number) => {
        if (y + need > 284) { pdf.addPage(); y = M; }
      };

      // ── HEADER ────────────────────────────────────────────────────────
      pdf.setFillColor(0, 31, 63);
      pdf.rect(0, 0, W, 26, 'F');

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(18);
      pdf.setTextColor(255, 255, 255);
      pdf.text('BALIK SEFASI', M, 11);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(0, 169, 165);
      pdf.text('Tekne Kiralama ve Balik Avi Turlari', M, 17);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(13);
      pdf.setTextColor(0, 169, 165);
      pdf.text('RANDEVU LISTESI', W - M, 11, { align: 'right' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7);
      pdf.setTextColor(160, 160, 160);
      pdf.text('www.baliksefasi.com', W - M, 17, { align: 'right' });

      y = 32;

      // ── BİLGİ KARTI SATIRI ───────────────────────────────────────────
      const cW = (CW - 6) / 4;
      const cardData = [
        { label: 'TARIH',          value: tr(formattedDate), big: false },
        { label: 'TEKNE',          value: tr(boatName),      big: false },
        { label: 'TOPLAM RANDEVU', value: String(activeData.length), big: true },
        { label: 'TOPLAM KISI',    value: String(totalPeople),       big: true,
          sub: `${totalAdults} Yetiskin  ${totalChildren} Cocuk` },
      ];

      cardData.forEach((c, i) => {
        const cx = M + i * (cW + 2);
        pdf.setFillColor(247, 248, 250);
        pdf.roundedRect(cx, y, cW, 20, 1.5, 1.5, 'F');
        pdf.setFillColor(0, 169, 165);
        pdf.rect(cx, y, cW, 1.2, 'F');

        pdf.setFontSize(6.5);
        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(150, 150, 150);
        pdf.text(c.label, cx + 3, y + 5.5);

        if (c.big) {
          pdf.setFontSize(15);
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(0, 169, 165);
          pdf.text(c.value, cx + 3, y + 15);
        } else {
          pdf.setFontSize(8);
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(0, 31, 63);
          const lines = pdf.splitTextToSize(c.value, cW - 6) as string[];
          pdf.text(lines.slice(0, 2), cx + 3, y + 10);
        }

        if (c.sub) {
          pdf.setFontSize(6);
          pdf.setFont('helvetica', 'normal');
          pdf.setTextColor(170, 170, 170);
          pdf.text(c.sub, cx + 3, y + 18.5);
        }
      });

      y += 26;

      // ── SAAT DİLİMİ BLOKLARI ─────────────────────────────────────────
      // Kolon genişlikleri: # | İsim | Telefon | Rez.No | Kişi | Koltuklar
      const cols = [8, 48, 30, 34, 18, CW - 8 - 48 - 30 - 34 - 18]; // toplam = 190
      const colX = cols.reduce<number[]>((acc, w, i) => {
        acc.push(i === 0 ? M : acc[i - 1] + cols[i - 1]);
        return acc;
      }, []);
      const ROW_H = 7;

      Object.keys(activeGrouped).sort().forEach(timeKey => {
        const slotRes: Reservation[] = activeGrouped[timeKey];
        const timeMatch = timeKey.match(/(\d{2}:\d{2}\s*-\s*\d{2}:\d{2})/);
        const timeDisplay = timeMatch ? timeMatch[1] : timeKey;
        const slotPeople = slotRes.reduce((s, r) => s + (r.totalPeople || 0), 0);

        // Slot başlık çubuğu
        nextPage(8 + 6 + ROW_H * 2);
        pdf.setFillColor(0, 169, 165);
        pdf.rect(M, y, CW, 8, 'F');
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.setTextColor(255, 255, 255);
        pdf.text(timeDisplay, M + 3, y + 5.5);
        pdf.setFontSize(8);
        pdf.setFont('helvetica', 'normal');
        pdf.text(`${slotRes.length} randevu · ${slotPeople} kisi`, W - M - 3, y + 5.5, { align: 'right' });
        y += 8;

        // Kolon başlıkları
        pdf.setFillColor(234, 250, 250);
        pdf.rect(M, y, CW, 6, 'F');
        pdf.setFontSize(7);
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(0, 169, 165);
        ['#', 'ISIM', 'TELEFON', 'REZ. NO', 'KISI', 'KOLTUKLAR'].forEach((h, i) => {
          pdf.text(h, colX[i] + 2, y + 4.2);
        });
        pdf.setDrawColor(0, 169, 165);
        pdf.setLineWidth(0.3);
        pdf.line(M, y + 6, M + CW, y + 6);
        y += 6;

        // Satırlar
        slotRes.forEach((res, ri) => {
          nextPage(ROW_H + 2);

          if (ri % 2 === 0) {
            pdf.setFillColor(255, 255, 255);
          } else {
            pdf.setFillColor(245, 255, 254);
          }
          pdf.rect(M, y, CW, ROW_H, 'F');

          // #
          pdf.setFontSize(8);
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(0, 169, 165);
          pdf.text(String(ri + 1), colX[0] + 2, y + 4.8);

          // İsim (+ promo kod varsa yıldız)
          const nameText = cap(res.userName || 'Bilinmiyor').substring(0, 26);
          const promoSuffix = (res as any).promoCode?.code ? ` [${(res as any).promoCode.code}]` : '';
          pdf.setFont('helvetica', 'bold');
          pdf.setTextColor(0, 31, 63);
          pdf.text(nameText + promoSuffix, colX[1] + 2, y + 4.8);

          // Telefon
          pdf.setFont('helvetica', 'normal');
          pdf.setTextColor(60, 60, 60);
          pdf.text(tr((res as any).userPhone || '-'), colX[2] + 2, y + 4.8);

          // Rez. No
          pdf.setFontSize(7);
          pdf.setTextColor(120, 120, 120);
          pdf.text(tr(res.reservationNumber || '-'), colX[3] + 2, y + 4.8);

          // Kişi
          pdf.setFontSize(8);
          pdf.setTextColor(60, 60, 60);
          const pStr = `${res.totalPeople||0}(${res.adultCount||0}Y${(res.childCount||0)>0?`+${res.childCount}C`:''})`;
          pdf.text(pStr, colX[4] + 2, y + 4.8);

          // Koltuklar
          const seatStr = (res.selectedSeats || []).join(', ') || '-';
          pdf.setFontSize(7.5);
          pdf.text(seatStr.substring(0, 22), colX[5] + 2, y + 4.8);

          // Alt çizgi
          pdf.setDrawColor(225, 240, 240);
          pdf.setLineWidth(0.15);
          pdf.line(M, y + ROW_H, M + CW, y + ROW_H);

          y += ROW_H;
        });

        y += 5;
      });

      // ── FOOTER ────────────────────────────────────────────────────────
      nextPage(8);
      pdf.setDrawColor(210, 210, 210);
      pdf.setLineWidth(0.25);
      pdf.line(M, y, M + CW, y);
      y += 4;
      pdf.setFontSize(7);
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(160, 160, 160);
      pdf.text('Balik Sefasi Rezervasyon Sistemi · baliksefasi.com', M, y);
      pdf.text(`Olusturulma: ${generatedAt}`, W - M, y, { align: 'right' });

      pdf.save(fileName);
      setShowExportModal(false);
    } catch (err) {
      console.error('PDF hatası:', err);
      alert('PDF oluşturulurken hata oluştu.');
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const stats = {
    total: reservations.length,
    pending: reservations.filter((r) => r.status === 'pending').length,
    confirmed: reservations.filter((r) => r.status === 'confirmed').length,
    cancelled: reservations.filter((r) => r.status === 'cancelled').length,
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#001F3F] via-[#001529] to-black pb-24 pt-24">
      {/* Header */}
      <div className="relative overflow-hidden border-b border-white/10">
        <div className="absolute inset-0 bg-gradient-to-r from-green-500/10 to-transparent" />
        <div className="container mx-auto px-4 py-8 relative">
          <button
            onClick={() => router.push('/admin-sefa3986')}
            className="flex items-center gap-2 text-white/60 hover:text-white mb-4 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
            Geri Dön
          </button>

          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <h1 className="text-2xl md:text-4xl font-bold text-white mb-1 md:mb-2">
                Randevu Yönetimi 📅
              </h1>
              <p className="text-white/60 text-sm md:text-lg">
                Tüm rezervasyonları görüntüleyin ve yönetin
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => router.push('/admin-sefa3986/add-reservation')}
                className="flex items-center gap-1.5 px-3 py-2 md:px-6 md:py-3 text-sm md:text-base bg-gradient-to-r from-purple-500 to-purple-600 hover:from-purple-600 hover:to-purple-700 text-white font-semibold rounded-xl transition-all shadow-lg shadow-purple-500/30"
              >
                <Plus className="w-4 h-4 md:w-5 md:h-5" />
                <span className="hidden sm:inline">Randevu Ekle</span>
                <span className="sm:hidden">Ekle</span>
              </button>
              <button
                onClick={() => setShowExportModal(true)}
                className="flex items-center gap-1.5 px-3 py-2 md:px-6 md:py-3 text-sm md:text-base bg-gradient-to-r from-[#00A9A5] to-[#008B87] hover:from-[#008B87] hover:to-[#00A9A5] text-white font-semibold rounded-xl transition-all shadow-lg shadow-[#00A9A5]/30"
              >
                <Download className="w-4 h-4 md:w-5 md:h-5" />
                <span className="hidden sm:inline">Günlük Liste İndir</span>
                <span className="sm:hidden">Liste</span>
              </button>
              {canArchive && (
              <button
                onClick={() => { setShowArchiveModal(true); setArchivePreview(null); setArchiveMonth(''); }}
                className="flex items-center gap-1.5 px-3 py-2 md:px-6 md:py-3 text-sm md:text-base bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white font-semibold rounded-xl transition-all shadow-lg shadow-orange-500/30"
              >
                <Archive className="w-4 h-4 md:w-5 md:h-5" />
                <span className="hidden sm:inline">Aylık Arşiv</span>
                <span className="sm:hidden">Arşiv</span>
              </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8">
        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white/5 border border-white/10 rounded-xl p-4"
          >
            <p className="text-white/60 text-sm mb-1">Toplam</p>
            <p className="text-3xl font-bold text-white">{stats.total}</p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-yellow-500/5 border border-yellow-500/20 rounded-xl p-4"
          >
            <p className="text-yellow-400/60 text-sm mb-1">Beklemede</p>
            <p className="text-3xl font-bold text-yellow-400">{stats.pending}</p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="bg-green-500/5 border border-green-500/20 rounded-xl p-4"
          >
            <p className="text-green-400/60 text-sm mb-1">Onaylandı</p>
            <p className="text-3xl font-bold text-green-400">{stats.confirmed}</p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3 }}
            className="bg-red-500/5 border border-red-500/20 rounded-xl p-4"
          >
            <p className="text-red-400/60 text-sm mb-1">İptal</p>
            <p className="text-3xl font-bold text-red-400">{stats.cancelled}</p>
          </motion.div>
        </div>

        {/* Filters */}
        <div className="bg-white/5 border border-white/10 rounded-xl p-6 mb-6">
          {/* Durum Filtresi Butonları */}
          <div className="flex flex-wrap gap-3 mb-6 pb-6 border-b border-white/10">
            <button
              onClick={() => setStatusFilter('all')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                statusFilter === 'all'
                  ? 'bg-white/20 text-white border-2 border-white/40'
                  : 'bg-white/5 text-white/60 border border-white/10 hover:bg-white/10'
              }`}
            >
              <span>📋</span>
              <span>Tümü</span>
              <span className="ml-1 px-2 py-0.5 bg-white/10 rounded-full text-xs">
                {stats.total}
              </span>
            </button>
            
            <button
              onClick={() => setStatusFilter('pending')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                statusFilter === 'pending'
                  ? 'bg-yellow-500/20 text-yellow-400 border-2 border-yellow-500/40'
                  : 'bg-white/5 text-white/60 border border-white/10 hover:bg-yellow-500/10'
              }`}
            >
              <span>⏳</span>
              <span>Bekleyen</span>
              <span className="ml-1 px-2 py-0.5 bg-yellow-500/20 rounded-full text-xs">
                {stats.pending}
              </span>
            </button>
            
            <button
              onClick={() => setStatusFilter('confirmed')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                statusFilter === 'confirmed'
                  ? 'bg-green-500/20 text-green-400 border-2 border-green-500/40'
                  : 'bg-white/5 text-white/60 border border-white/10 hover:bg-green-500/10'
              }`}
            >
              <span>✅</span>
              <span>Onaylı</span>
              <span className="ml-1 px-2 py-0.5 bg-green-500/20 rounded-full text-xs">
                {stats.confirmed}
              </span>
            </button>
            
            <button
              onClick={() => setStatusFilter('cancelled')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-all ${
                statusFilter === 'cancelled'
                  ? 'bg-red-500/20 text-red-400 border-2 border-red-500/40'
                  : 'bg-white/5 text-white/60 border border-white/10 hover:bg-red-500/10'
              }`}
            >
              <span>❌</span>
              <span>İptal</span>
              <span className="ml-1 px-2 py-0.5 bg-red-500/20 rounded-full text-xs">
                {stats.cancelled}
              </span>
            </button>
          </div>

          {/* İlk Satır */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            {/* Search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Ad, email, tekne veya tur ara..."
                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-white placeholder-white/40 focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all"
              />
            </div>

            {/* Date Filter - Kaldırıldı, sadece spesifik tarih kullanılıyor */}
          </div>

          {/* İkinci Satır */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Specific Date Picker */}
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" />
              <input
                type="date"
                value={specificDate}
                onChange={(e) => setSpecificDate(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-white focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all"
              />
            </div>

            {/* Boat Filter */}
            <div className="relative">
              <Ship className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" />
              <select
                value={boatFilter}
                onChange={(e) => setBoatFilter(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-white focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all appearance-none cursor-pointer"
              >
                <option value="all">Tüm Tekneler</option>
                {boats.map((boat) => (
                  <option key={boat.id} value={boat.id}>
                    {boat.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Time Slot Filter */}
            <div className="relative">
              <Clock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" />
              <select
                value={timeSlotFilter}
                onChange={(e) => setTimeSlotFilter(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-3 text-white focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all appearance-none cursor-pointer"
                disabled={availableTimeSlotsForFilter.length === 0}
              >
                <option value="all">
                  {availableTimeSlotsForFilter.length === 0 ? 'Önce Tekne Seçin' : 'Tüm Saatler'}
                </option>
                {availableTimeSlotsForFilter.map((slot, index) => (
                  <option key={index} value={`${slot.start}-${slot.end}`}>
                    {slot.start} - {slot.end}
                    {slot.displayName ? ` (${slot.displayName})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Clear Filters Button */}
          <div className="mt-4 flex flex-wrap justify-between items-center gap-4">
             {/* Geçmiş Verileri Getir Toggle */}
             <div className="flex items-center gap-2 bg-white/5 border border-white/10 px-3 py-2 rounded-xl">
               <input 
                 type="checkbox" 
                 id="showHistory" 
                 checked={showAllHistory} 
                 onChange={(e) => setShowAllHistory(e.target.checked)}
                 className="w-4 h-4 rounded border-gray-500 text-[#00A9A5] focus:ring-[#00A9A5] cursor-pointer"
               />
               <label htmlFor="showHistory" className="text-sm text-white/80 cursor-pointer select-none">
                 Tüm Geçmiş Kayıtları Getir (Daha Yavaş)
               </label>
             </div>

            {(searchTerm || statusFilter !== 'all' || specificDate || boatFilter !== 'all' || timeSlotFilter !== 'all') && (
              <button
                onClick={() => {
                  setSearchTerm('');
                  setStatusFilter('all');
                  setSpecificDate('');
                  setBoatFilter('all');
                  setTimeSlotFilter('all');
                  setSelectedReservations([]);
                }}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl transition-colors text-sm"
              >
                Filtreleri Temizle
              </button>
            )}
          </div>
        </div>

        {/* Toplu Onay Butonları */}
        {filteredReservations.filter(r => r.status === 'pending').length > 0 && (
          <div className="bg-gradient-to-r from-[#00A9A5]/10 to-[#6B9BC3]/10 border border-[#00A9A5]/30 rounded-xl p-4 mb-6">
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div className="flex items-center gap-4">
                <button
                  onClick={toggleSelectAll}
                  className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors text-sm font-medium flex items-center gap-2"
                >
                  <input
                    type="checkbox"
                    checked={selectedReservations.length === filteredReservations.filter(r => r.status === 'pending').length && selectedReservations.length > 0}
                    onChange={() => {}}
                    className="w-4 h-4 rounded"
                  />
                  Tümünü Seç ({filteredReservations.filter(r => r.status === 'pending').length})
                </button>
                
                {selectedReservations.length > 0 && (
                  <span className="text-white/70 text-sm">
                    {selectedReservations.length} rezervasyon seçildi
                  </span>
                )}
              </div>

              {selectedReservations.length > 0 && (
                <button
                  onClick={handleBulkApprove}
                  disabled={bulkApproving}
                  className="px-6 py-2 bg-gradient-to-r from-[#00A9A5] to-[#008985] hover:from-[#00C9C5] hover:to-[#00A9A5] text-white rounded-lg font-semibold transition-all shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {bulkApproving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Onaylanıyor...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4" />
                      Seçilenleri Onayla ({selectedReservations.length})
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Reservations List */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-12 h-12 text-[#00A9A5] animate-spin" />
          </div>
        ) : filteredReservations.length === 0 ? (
          <div className="bg-white/5 border border-white/10 rounded-xl p-12 text-center">
            <Calendar className="w-16 h-16 text-white/40 mx-auto mb-4" />
            <h3 className="text-xl font-bold text-white mb-2">
              Rezervasyon Bulunamadı
            </h3>
            <p className="text-white/60">
              {searchTerm || statusFilter !== 'all' || specificDate || boatFilter !== 'all' || timeSlotFilter !== 'all'
                ? 'Filtreleri değiştirerek tekrar deneyin'
                : 'Henüz hiç rezervasyon yapılmamış'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredReservations.map((reservation, index) => (
              <motion.div
                key={reservation.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                className="bg-white/5 border border-white/10 rounded-xl p-6 hover:bg-white/10 transition-all"
              >
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  {/* Left: Compact Info */}
                  <div className="md:col-span-3 space-y-3">
                    {/* Status & Reservation Number */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {/* Checkbox - Sadece pending rezervasyonlar için */}
                        {reservation.status === 'pending' && (
                          <input
                            type="checkbox"
                            checked={selectedReservations.includes(reservation.id)}
                            onChange={() => toggleReservationSelection(reservation.id)}
                            className="w-5 h-5 rounded border-2 border-[#00A9A5] text-[#00A9A5] focus:ring-[#00A9A5] cursor-pointer"
                          />
                        )}
                        <div className="flex items-center gap-2">
                          <div className={`flex items-center gap-2 px-3 py-1 rounded-full border ${getStatusColor(reservation.status)}`}>
                            {reservation.status === 'confirmed' && <CheckCircle className="w-4 h-4" />}
                            {reservation.status === 'pending' && <Clock className="w-4 h-4" />}
                            {reservation.status === 'cancelled' && <XCircle className="w-4 h-4" />}
                            <span className="text-sm font-medium">{getStatusText(reservation.status)}</span>
                          </div>
                          
                          {/* WhatsApp Durum Badges */}
                          <div className="flex items-center gap-1">
                            {/* Hoş Geldiniz Mesajı Badge (Opt-in) */}
                            {(reservation as any).whatsappConsent && (
                              <div 
                                className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${
                                  (reservation as any).welcomeMessageSent 
                                    ? 'bg-blue-500/20 text-blue-400 border border-blue-500/50' 
                                    : 'bg-gray-500/20 text-gray-400 border border-gray-500/50'
                                }`}
                                title={
                                  (reservation as any).welcomeMessageSent 
                                    ? `Hoş geldiniz mesajı gönderildi (Opt-in)` 
                                    : 'Hoş geldiniz mesajı bekliyor'
                                }
                              >
                                <MessageCircle className="w-3 h-3" />
                                {(reservation as any).welcomeMessageSent ? '👋' : '⏳'}
                              </div>
                            )}
                            
                            {/* Onay Mesajı Badge */}
                            {reservation.status === 'confirmed' && (
                              <div 
                                className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${
                                  (reservation as any).whatsappSent 
                                    ? 'bg-green-500/20 text-green-400 border border-green-500/50' 
                                    : 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/50'
                                }`}
                                title={
                                  (reservation as any).whatsappSent 
                                    ? `Onay mesajı gönderildi: ${(reservation as any).whatsappSentAt ? new Date((reservation as any).whatsappSentAt).toLocaleString('tr-TR') : ''}` 
                                    : 'Onay mesajı henüz gönderilmedi'
                                }
                              >
                                <MessageCircle className="w-3 h-3" />
                                {(reservation as any).whatsappSent ? '✓' : '⏳'}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-white/40 text-xs">Rezervasyon No</p>
                        <p className="text-[#00A9A5] font-mono font-bold">
                          {(reservation as any).reservationNumber || `RV-${reservation.id.slice(0, 8)}`}
                        </p>
                      </div>
                    </div>

                    {/* Compact Info Grid */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
                      <div>
                        <p className="text-white/40 text-xs">🚢 Tekne</p>
                        <p className="text-white font-medium">{reservation.boatName}</p>
                      </div>
                      <div>
                        <p className="text-white/40 text-xs">🎣 Tur</p>
                        <p className="text-white font-medium">{reservation.tourName}</p>
                      </div>
                      <div>
                        <p className="text-white/40 text-xs">📅 Tarih</p>
                        <p className="text-white font-medium">
                          {(() => {
                            // Tarih string'ini parse et (UTC değil!)
                            let dateStr = reservation.date;
                            if (typeof dateStr === 'string' && dateStr.includes('T')) {
                              dateStr = dateStr.split('T')[0];
                            }
                            const [year, month, day] = dateStr.split('-');
                            const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
                            return date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
                          })()}
                        </p>
                      </div>
                      <div>
                        <p className="text-white/40 text-xs">⏰ Saat</p>
                        <p className="text-white font-medium">{getRealTimeSlotDisplay(reservation)}</p>
                      </div>
                    </div>

                    {/* User Info - Compact */}
                    <div className="flex items-center gap-4 text-sm border-t border-white/10 pt-3">
                      <div className={`px-2 py-1 rounded text-xs font-semibold ${
                        reservation.userId === 'guest' ? 'bg-orange-500/20 text-orange-400' : 'bg-blue-500/20 text-blue-400'
                      }`}>
                        {reservation.userId === 'guest' ? '👤' : '⭐'}
                      </div>
                      <div className="flex-1 grid grid-cols-2 md:grid-cols-4 gap-2">
                        <div>
                          <p className="text-white/40 text-xs">👤 Ad</p>
                          <p className="text-white font-medium truncate">{reservation.userName}</p>
                        </div>
                        <div>
                          <p className="text-white/40 text-xs">📞 Telefon</p>
                          <p className="text-white font-medium">{(reservation as any).userPhone || '-'}</p>
                        </div>
                        <div>
                          <p className="text-white/40 text-xs">👥 Kişi</p>
                          <p className="text-white font-medium">{reservation.totalPeople} kişi</p>
                        </div>
                        <div>
                          <p className="text-white/40 text-xs">💰 Tutar</p>
                          <p className="text-[#00A9A5] font-bold">₺{reservation.totalPrice}</p>
                        </div>
                      </div>
                    </div>

                    {/* Ekipman & Koltuk - Compact */}
                    <div className="flex items-center gap-4 text-xs border-t border-white/10 pt-3">
                      {(reservation.adultCount > 0 || reservation.childCount > 0) && (
                        <div className="flex items-center gap-2">
                          <span className="text-white/40">🎣</span>
                          <span className="text-white">
                            {reservation.adultCount > 0 && `${reservation.adultCount} Yetişkin`}
                            {reservation.childCount > 0 && ` • ${reservation.childCount} Çocuk`}
                            {(reservation as any).equipmentType === 'with' ? ' (Ekipman ✓)' : ' (Kendi)'}
                          </span>
                        </div>
                      )}
                      {reservation.selectedSeats && reservation.selectedSeats.length > 0 && (
                        <div className="flex items-center gap-2">
                          <span className="text-white/40">💺</span>
                          <span className="text-white">
                            {reservation.selectedSeats.slice(0, 4).map((seatId: number) => {
                              const side = seatId <= 6 ? 'IS' : 'SA';
                              const position = seatId <= 6 ? seatId : seatId - 6;
                              const boatCode = boats.find((b: any) => b.id === reservation.boatId)?.code || 'T?';
                              return `${boatCode}_${side}${position}`;
                            }).join(', ')}
                            {reservation.selectedSeats.length > 4 && ` +${reservation.selectedSeats.length - 4}`}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Kim onayladı / iptal etti */}
                    {(reservation as any).statusUpdatedByName && reservation.status !== 'pending' && (
                      <div className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg border mt-1 ${
                        reservation.status === 'confirmed'
                          ? 'bg-green-500/8 border-green-500/20 text-green-400'
                          : 'bg-red-500/8 border-red-500/20 text-red-400'
                      }`}>
                        <span className="text-base leading-none">
                          {reservation.status === 'confirmed' ? '✅' : '❌'}
                        </span>
                        <span className="font-medium">
                          {reservation.status === 'confirmed' ? 'Onaylayan:' : 'İptal Eden:'}
                        </span>
                        <span className="font-bold">{(reservation as any).statusUpdatedByName}</span>
                        {(reservation as any).statusUpdatedAt && (
                          <>
                            <span className="text-white/20 mx-0.5">•</span>
                            <span className="opacity-70">
                              {new Date((reservation as any).statusUpdatedAt).toLocaleDateString('tr-TR', {
                                day: '2-digit', month: 'short', year: 'numeric',
                              })}
                            </span>
                            <span className="opacity-70">
                              {new Date((reservation as any).statusUpdatedAt).toLocaleTimeString('tr-TR', {
                                hour: '2-digit', minute: '2-digit',
                              })}
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-col justify-center">
                    {/* Actions - Compact */}
                    <div className="grid grid-cols-2 md:grid-cols-1 gap-1.5">
                      {/* Bekliyor Butonu */}
                      <button
                        onClick={() => updateReservationStatus(reservation.id, 'pending')}
                        disabled={reservation.status === 'pending'}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                          reservation.status === 'pending'
                            ? 'bg-yellow-500/30 border-2 border-yellow-500 text-yellow-300 cursor-not-allowed'
                            : 'bg-yellow-500/20 hover:bg-yellow-500/30 border border-yellow-500/50 text-yellow-400'
                        }`}
                      >
                        <Clock className="w-4 h-4" />
                        {reservation.status === 'pending' ? '● Bekliyor' : 'Bekliyor Yap'}
                      </button>

                      {/* Onayla Butonu */}
                      <button
                        onClick={() => updateReservationStatus(reservation.id, 'confirmed')}
                        disabled={reservation.status === 'confirmed'}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                          reservation.status === 'confirmed'
                            ? 'bg-green-500/30 border-2 border-green-500 text-green-300 cursor-not-allowed'
                            : 'bg-green-500/20 hover:bg-green-500/30 border border-green-500/50 text-green-400'
                        }`}
                      >
                        <CheckCircle className="w-4 h-4" />
                        {reservation.status === 'confirmed' ? '● Onaylandı' : 'Onayla'}
                      </button>

                      {/* İptal Et Butonu */}
                      <button
                        onClick={() => updateReservationStatus(reservation.id, 'cancelled')}
                        disabled={reservation.status === 'cancelled'}
                        className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                          reservation.status === 'cancelled'
                            ? 'bg-red-500/30 border-2 border-red-500 text-red-300 cursor-not-allowed'
                            : 'bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-400'
                        }`}
                      >
                        <XCircle className="w-4 h-4" />
                        {reservation.status === 'cancelled' ? '● İptal Edildi' : 'İptal Et'}
                      </button>

                      {/* WhatsApp Onay Mesajı */}
                      <button
                        onClick={() => sendApprovalMessage(reservation)}
                        disabled={!reservation.userPhone}
                        className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors bg-[#25D366]/20 hover:bg-[#25D366]/30 border border-[#25D366]/50 text-[#25D366] disabled:opacity-50 disabled:cursor-not-allowed"
                        title="WhatsApp Onay Mesajı Gönder"
                      >
                        <MessageCircle className="w-4 h-4" />
                        WhatsApp
                      </button>

                      {/* Düzenle Butonu */}
                      <button
                        onClick={() => openEditModal(reservation)}
                        className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/50 text-blue-400"
                        title="Rezervasyonu Düzenle"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                        Düzenle
                      </button>

                      {/* Sil Butonu */}
                      <button
                        onClick={() => handleDeleteReservation(reservation.id, reservation.reservationNumber || 'N/A')}
                        className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors bg-gray-500/20 hover:bg-red-500/30 border border-gray-500/50 hover:border-red-500/50 text-gray-400 hover:text-red-400"
                        title="Rezervasyonu Kalıcı Olarak Sil"
                      >
                        <Trash2 className="w-4 h-4" />
                        Sil
                      </button>

                      {/* WhatsApp İptal Mesajı */}
                      <button
                        onClick={() => sendCancellationMessage(reservation)}
                        disabled={!reservation.userPhone}
                        className="col-span-2 md:col-span-1 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm transition-colors bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/50 text-orange-400 disabled:opacity-50 disabled:cursor-not-allowed"
                        title="WhatsApp İptal Mesajı Gönder"
                      >
                        <Send className="w-4 h-4" />
                        İptal Mesajı
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Export Modal */}
      {showExportModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-gradient-to-br from-gray-900 to-black border border-white/10 rounded-2xl p-8 max-w-md w-full"
          >
            <h3 className="text-2xl font-bold text-white mb-6">Randevu Listesi İndir</h3>
            
            {/* Date Input */}
            <div className="mb-4">
              <label className="block text-white/80 text-sm font-medium mb-2">
                Tarih Seçin
              </label>
              <input
                type="date"
                value={exportDate}
                onChange={(e) => setExportDate(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all"
              />
            </div>

            {/* Boat Select */}
            <div className="mb-4">
              <label className="block text-white/80 text-sm font-medium mb-2">
                Tekne Seçin
              </label>
              <select
                value={exportBoat}
                onChange={(e) => {
                  const boatId = e.target.value;
                  setExportBoat(boatId);
                  setExportTimeSlots([]);
                  
                  // Seçilen teknenin saat dilimlerini al
                  if (boatId !== 'all') {
                    const selectedBoat = boats.find(b => b.id === boatId);
                    if (selectedBoat && selectedBoat.timeSlots && selectedBoat.timeSlots.length > 0) {
                      setAvailableTimeSlots(selectedBoat.timeSlots);
                    } else {
                      setAvailableTimeSlots([]);
                    }
                  } else {
                    setAvailableTimeSlots([]);
                  }
                }}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all appearance-none cursor-pointer"
              >
                <option value="all">Tüm Tekneler</option>
                {boats.map((boat) => (
                  <option key={boat.id} value={boat.id}>
                    {boat.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Time Slots Selection */}
            {exportBoat !== 'all' && availableTimeSlots.length > 0 && (
              <div className="mb-6">
                <label className="block text-white/80 text-sm font-medium mb-3">
                  Saat Dilimleri Seçin (Birden fazla seçilebilir)
                </label>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {availableTimeSlots.map((slot, index) => {
                    const slotId = index.toString();
                    const isSelected = exportTimeSlots.includes(slotId);
                    
                    return (
                      <button
                        key={index}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setExportTimeSlots(exportTimeSlots.filter(id => id !== slotId));
                          } else {
                            setExportTimeSlots([...exportTimeSlots, slotId]);
                          }
                        }}
                        className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border transition-all ${
                          isSelected
                            ? 'bg-[#00A9A5]/20 border-[#00A9A5] text-white'
                            : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${
                            isSelected ? 'bg-[#00A9A5] border-[#00A9A5]' : 'border-white/30'
                          }`}>
                            {isSelected && (
                              <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                              </svg>
                            )}
                          </div>
                          <div className="text-left">
                            <div className="font-semibold">{slot.displayName || `${slot.start} - ${slot.end}`}</div>
                            <div className="text-xs text-white/50">⏰ {slot.start} - {slot.end}</div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                
                {/* Tümünü Seç / Temizle Butonları */}
                <div className="flex gap-2 mt-3">
                  <button
                    type="button"
                    onClick={() => setExportTimeSlots(availableTimeSlots.map((_, i) => i.toString()))}
                    className="flex-1 px-3 py-2 bg-white/5 hover:bg-white/10 text-white/70 text-sm rounded-lg transition-colors"
                  >
                    Tümünü Seç
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportTimeSlots([])}
                    className="flex-1 px-3 py-2 bg-white/5 hover:bg-white/10 text-white/70 text-sm rounded-lg transition-colors"
                  >
                    Temizle
                  </button>
                </div>
              </div>
            )}

            {/* Uyarı mesajı */}
            {exportBoat !== 'all' && availableTimeSlots.length === 0 && (
              <div className="mb-6 p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
                <p className="text-yellow-400 text-sm">
                  ⚠️ Bu teknede henüz saat dilimi tanımlanmamış. Lütfen önce tekne ayarlarından saat dilimlerini ekleyin.
                </p>
              </div>
            )}

            {exportBoat === 'all' && (
              <div className="mb-6 p-4 bg-blue-500/10 border border-blue-500/30 rounded-xl">
                <p className="text-blue-400 text-sm">
                  ℹ️ Saat dilimi seçimi için lütfen önce bir tekne seçin.
                </p>
              </div>
            )}

            {/* Buttons */}
            <div className="flex gap-3">
              <button
                onClick={() => setShowExportModal(false)}
                className="flex-1 px-6 py-3 bg-white/10 hover:bg-white/20 text-white rounded-xl transition-colors"
              >
                İptal
              </button>
              <button
                onClick={handleExport}
                disabled={!exportDate || exportTimeSlots.length === 0 || isGeneratingPDF}
                className="flex-1 px-6 py-3 bg-gradient-to-r from-[#00A9A5] to-[#008B87] hover:from-[#008B87] hover:to-[#00A9A5] text-white font-semibold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isGeneratingPDF ? (
                  <>
                    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
                    </svg>
                    PDF Oluşturuluyor...
                  </>
                ) : (
                  <>İndir {exportTimeSlots.length > 0 && `(${exportTimeSlots.length} Saat)`}</>
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Archive Modal */}
      {canArchive && showArchiveModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-gradient-to-br from-gray-900 to-black border border-white/10 rounded-2xl p-6 max-w-lg w-full max-h-[90vh] flex flex-col"
          >
            {/* Başlık */}
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <Archive className="w-6 h-6 text-orange-400" />
                <h3 className="text-xl font-bold text-white">Aylık Arşiv & Temizlik</h3>
              </div>
              <button
                onClick={() => { setShowArchiveModal(false); setArchivePreview(null); setArchiveMonth(''); }}
                disabled={archiving}
                className="p-2 hover:bg-white/10 rounded-lg text-white/50 hover:text-white transition-colors"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <p className="text-white/50 text-xs mb-4">
              Bir aya tıklayın → veriyi getirin → CSV indirin → gerekirse silin.
            </p>

            {/* Ay listesi */}
            {!archiveMonth && (
              <div className="overflow-y-auto flex-1 pr-1">
                <div className="grid grid-cols-2 gap-2">
                  {pastMonths.map((m) => (
                    <button
                      key={m.key}
                      onClick={() => { setArchiveMonth(m.key); setArchivePreview(null); }}
                      className="px-4 py-3 bg-white/5 hover:bg-orange-500/20 border border-white/10 hover:border-orange-500/50 rounded-xl text-white text-sm font-medium transition-all text-left"
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Seçili ay detayı */}
            {archiveMonth && (
              <div className="flex-1 flex flex-col">
                {/* Seçili ay başlığı + geri */}
                <div className="flex items-center gap-2 mb-4">
                  <button
                    onClick={() => { setArchiveMonth(''); setArchivePreview(null); }}
                    disabled={archiving}
                    className="p-1.5 hover:bg-white/10 rounded-lg text-white/50 hover:text-white transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <span className="text-white font-semibold text-lg">
                    {pastMonths.find(m => m.key === archiveMonth)?.label ?? archiveMonth}
                  </span>
                </div>

                {/* Yükleme / Önizleme */}
                {archivePreview === null && !archiving && (
                  <button
                    onClick={loadArchivePreview}
                    className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-xl transition-all mb-3"
                  >
                    <Search className="w-5 h-5" />
                    Kayıtları Getir
                  </button>
                )}

                {archiving && (
                  <div className="flex items-center justify-center py-8 gap-3 text-white/60">
                    <Loader2 className="w-6 h-6 animate-spin text-orange-400" />
                    İşlem devam ediyor...
                  </div>
                )}

                {archivePreview !== null && !archiving && (
                  <div className="space-y-3">
                    {/* Sonuç kutusu */}
                    <div className={`p-4 rounded-xl border ${
                      archivePreview.count === 0
                        ? 'bg-yellow-500/10 border-yellow-500/30'
                        : 'bg-white/5 border-white/10'
                    }`}>
                      {archivePreview.count === 0 ? (
                        <p className="text-yellow-400 text-sm">Bu ay için kayıt bulunamadı.</p>
                      ) : (
                        <div className="space-y-1 text-sm">
                          <p className="text-white font-bold text-base">{archivePreview.count} rezervasyon</p>
                          <div className="flex gap-3 text-xs text-white/50 mt-1">
                            <span className="text-green-400">✓ Onaylı: {archivePreview.docs.filter(r => r.status === 'confirmed').length}</span>
                            <span className="text-yellow-400">⏳ Bekleyen: {archivePreview.docs.filter(r => r.status === 'pending').length}</span>
                            <span className="text-red-400">✗ İptal: {archivePreview.docs.filter(r => r.status === 'cancelled').length}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* CSV İndir */}
                    {archivePreview.count > 0 && (
                      <button
                        onClick={handleArchiveDownloadCSV}
                        className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white font-semibold rounded-xl transition-all"
                      >
                        <Download className="w-5 h-5" />
                        CSV İndir ({archivePreview.count} kayıt)
                      </button>
                    )}

                    {/* Uyarı */}
                    {archivePreview.count > 0 && (
                      <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl flex gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <p className="text-red-400 text-xs">
                          Silme geri alınamaz. Önce CSV'yi indirip yedekleyin.
                        </p>
                      </div>
                    )}

                    {/* Sil */}
                    {archivePreview.count > 0 && (
                      <button
                        onClick={handleArchiveDelete}
                        className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-red-500/10 hover:bg-red-500/30 border border-red-500/40 text-red-400 font-semibold rounded-xl transition-all"
                      >
                        <Trash2 className="w-5 h-5" />
                        Bu Ayı Sil ({archivePreview.count} kayıt)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>
      )}

      {/* Edit Modal */}
      {showEditModal && editingReservation && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-gradient-to-br from-gray-900 to-black border border-white/10 rounded-2xl p-8 max-w-2xl w-full max-h-[90vh] overflow-y-auto"
          >
            <div className="mb-6">
              <h3 className="text-2xl font-bold text-white mb-2">Rezervasyon Düzenle</h3>
              {editOccupiedSeats.length > 0 && (
                <p className="text-red-400 text-sm">
                  ⚠️ Bu saat diliminde {editOccupiedSeats.length} koltuk başka rezervasyonlarda kullanılıyor
                </p>
              )}
            </div>
            
            {/* Rezervasyon Bilgileri */}
            <div className="bg-white/5 border border-white/10 rounded-xl p-4 mb-6">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-white/40">Tekne</p>
                  <p className="text-white font-medium">{editingReservation.boatName}</p>
                </div>
                <div>
                  <p className="text-white/40">Tarih</p>
                  <p className="text-white font-medium">{editingReservation.date}</p>
                </div>
                <div className="col-span-2">
                  <p className="text-white/40">Saat</p>
                  <p className="text-white font-medium">{getRealTimeSlotDisplay(editingReservation)}</p>
                </div>
              </div>
            </div>

            {/* İsim Soyisim */}
            <div className="mb-6">
              <label className="block text-white/80 text-sm font-medium mb-3">
                İsim Soyisim
              </label>
              <div className="relative">
                <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" />
                <input
                  type="text"
                  value={editUserName}
                  onChange={(e) => setEditUserName(e.target.value)}
                  placeholder="Ad Soyad"
                  className="w-full bg-white/5 border border-white/10 rounded-xl pl-12 pr-4 py-3 text-white placeholder-white/40 focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all"
                />
              </div>
            </div>

            {/* Telefon Numarası */}
            <div className="mb-6">
              <label className="block text-white/80 text-sm font-medium mb-3">
                Telefon Numarası
              </label>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40" />
                <input
                  type="tel"
                  value={editPhoneNumber}
                  onChange={(e) => setEditPhoneNumber(e.target.value)}
                  placeholder="0555 123 4567"
                  className="w-full bg-white/5 border border-white/10 rounded-xl pl-12 pr-4 py-3 text-white placeholder-white/40 focus:border-[#00A9A5] focus:bg-white/10 outline-none transition-all"
                />
              </div>
            </div>

            {/* Kişi Sayısı */}
            <div className="mb-6">
              <label className="block text-white/80 text-sm font-medium mb-3">
                Kişi Sayısı
              </label>
              <div className="flex items-center gap-4">
                <button
                  onClick={() => setEditPeopleCount(Math.max(1, editPeopleCount - 1))}
                  className="w-10 h-10 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors flex items-center justify-center"
                >
                  -
                </button>
                <div className="flex-1 bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-white text-center font-bold text-xl">
                  {editPeopleCount} Kişi
                </div>
                <button
                  onClick={() => setEditPeopleCount(Math.min(12, editPeopleCount + 1))}
                  className="w-10 h-10 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors flex items-center justify-center"
                >
                  +
                </button>
              </div>
            </div>

            {/* Koltuk Seçimi */}
            <div className="mb-6">
              <label className="block text-white/80 text-sm font-medium mb-3">
                Koltuk Seçimi ({editSelectedSeats.length}/{editPeopleCount} seçildi)
              </label>
              <div className="bg-white/5 border border-white/10 rounded-xl p-4">
                <div className="grid grid-cols-6 gap-2">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((seatId) => {
                    const isSelected = editSelectedSeats.includes(seatId);
                    const isOriginal = (editingReservation.selectedSeats || []).includes(seatId);
                    const isOccupied = editOccupiedSeats.includes(seatId);
                    const side = seatId <= 6 ? 'IS' : 'SA';
                    const position = seatId <= 6 ? seatId : seatId - 6;
                    const boatCode = boats.find((b: any) => b.id === editingReservation.boatId)?.code || 'T?';
                    
                    return (
                      <button
                        key={seatId}
                        onClick={() => toggleSeatSelection(seatId)}
                        disabled={isOccupied}
                        className={`
                          aspect-square rounded-lg border-2 transition-all text-xs font-bold
                          ${isOccupied
                            ? 'bg-red-500/20 border-red-500 text-red-400 cursor-not-allowed opacity-70'
                            : isSelected 
                            ? 'bg-[#00A9A5]/30 border-[#00A9A5] text-[#00A9A5]' 
                            : 'bg-white/5 border-white/20 text-white/60 hover:border-white/40'
                          }
                          ${isOriginal && !isSelected && !isOccupied ? 'ring-2 ring-orange-500' : ''}
                        `}
                        title={
                          isOccupied 
                            ? 'Dolu - Başka rezervasyonda kullanılıyor' 
                            : isOriginal && !isSelected 
                            ? 'Orijinal koltuk - Kaldırılacak' 
                            : ''
                        }
                      >
                        <div className="text-[10px]">{boatCode}_{side}{position}</div>
                        <div>{seatId}</div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-4 text-xs">
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 bg-[#00A9A5]/30 border-2 border-[#00A9A5] rounded"></div>
                    <span className="text-white/60">Seçili</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 bg-red-500/20 border-2 border-red-500 rounded"></div>
                    <span className="text-white/60">Dolu (Başka Rez.)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 bg-white/5 border-2 border-white/20 ring-2 ring-orange-500 rounded"></div>
                    <span className="text-white/60">Kaldırılacak</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-4 bg-white/5 border-2 border-white/20 rounded"></div>
                    <span className="text-white/60">Boş</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Uyarı */}
            {editSelectedSeats.length !== editPeopleCount && (
              <div className="mb-6 p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
                <p className="text-yellow-400 text-sm">
                  ⚠️ Lütfen {editPeopleCount} kişi için {editPeopleCount} koltuk seçin!
                </p>
              </div>
            )}

            {/* Buttons */}
            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowEditModal(false);
                  setEditingReservation(null);
                }}
                className="flex-1 px-6 py-3 bg-white/10 hover:bg-white/20 text-white rounded-xl transition-colors"
              >
                İptal
              </button>
              <button
                onClick={handleSaveEdit}
                disabled={editSaving || editSelectedSeats.length !== editPeopleCount}
                className="flex-1 px-6 py-3 bg-gradient-to-r from-[#00A9A5] to-[#008B87] hover:from-[#008B87] hover:to-[#00A9A5] text-white font-semibold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {editSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Kaydediliyor...
                  </>
                ) : (
                  'Kaydet'
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}

// Yardımcı fonksiyonlar burada kalacak
function getStatusColor(status: string) {
  switch (status) {
    case 'confirmed':
      return 'bg-green-500/20 border-green-500/50 text-green-400';
    case 'pending':
      return 'bg-yellow-500/20 border-yellow-500/50 text-yellow-400';
    case 'cancelled':
      return 'bg-red-500/20 border-red-500/50 text-red-400';
    default:
      return 'bg-white/20 border-white/50 text-white';
  }
}

function getStatusText(status: string) {
  switch (status) {
    case 'confirmed':
      return 'Onaylandı';
    case 'pending':
      return 'Bekliyor';
    case 'cancelled':
      return 'İptal Edildi';
    default:
      return status;
  }
}
