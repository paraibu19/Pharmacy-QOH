import React, { useState, useRef, useMemo, useEffect } from 'react';
import { 
  Plus, Upload, Trash2, Edit2, Check, X as XIcon, FileSpreadsheet, 
  ClipboardPaste, ClipboardList, AlertCircle, Info, ArrowLeftRight, Loader2,
  AlertTriangle, Filter, Settings2, CalendarClock, History, RotateCcw, Search, Sparkles, RefreshCw,
  Camera, Image as ImageIcon, CheckCircle2, ThermometerSnowflake, UploadCloud, Cloud, ChevronRight, Calendar,
  Smartphone, QrCode, Copy, Coins
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Link } from 'react-router-dom';
import { PharmacyLocation, Medication, PHARMACY_NAMES } from '../types';
import { LOCATIONS } from '../constants';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { format, differenceInDays, isBefore, startOfToday, isSameMonth, addMonths, startOfMonth } from 'date-fns';
import { useMedications } from '../hooks/useMedications';
import { useAudits } from '../hooks/useAudits';
import { medicationOps, systemOps, translationCacheOps } from '../lib/firebaseOperations';
import { sharedDb } from '../lib/sharedDb';
import { translateIndications, batchTranslateIndications } from '../services/translationService';
import { formatNumber, parseSafeDate, formatSafeDate, formatExpirationDate } from '../lib/formatters';
import { localDb } from '../lib/localStorageDb';
import { storage } from '../lib/storage';
import { useSystemMetadata } from '../lib/useSystemMetadata';
import BrandGenericReportModal from '../components/BrandGenericReportModal';
import OracleQohModal from '../components/OracleQohModal';

import { db, auth, isLocalFallbackActive, isFallbackFirestoreError, isQuotaExceededError, activateLocalFallback, ensureCloudAvailabilityChecked } from '../lib/firebase';
import { signInAnonymously } from 'firebase/auth';
import { collection, query, where, getDocs } from 'firebase/firestore';

import LinkedItemsModal from '../components/LinkedItemsModal';
import MedicationFormModal from '../components/MedicationFormModal';
import MultiLocationLookupModal from '../components/MultiLocationLookupModal';

const DRAFT_STORAGE_KEY = 'admin_medication_draft';

export default function AdminDashboard() {
  const { lastUpdate, isMesaieedHidden, setMesaieedHidden } = useSystemMetadata();
  const hasInitializedExpirationReport = useRef(false);

  const [selectedLocation, setSelectedLocation] = useState<PharmacyLocation>(PharmacyLocation.ADULT);

  // Auto-switch away from Mesaieed if it gets hidden
  useEffect(() => {
    if (isMesaieedHidden && selectedLocation === PharmacyLocation.MESAIEED) {
      setSelectedLocation(PharmacyLocation.ADULT);
    }
  }, [isMesaieedHidden, selectedLocation]);

    const { medications, loading, error: fetchError, refresh, lastSynced, isSyncing } = useMedications(selectedLocation);
    const { medications: allMedications, refresh: refreshAll, isSyncing: isSyncingAll } = useMedications();

    const medicationsByItemCode = useMemo(() => {
      const map = new Map<string, Medication[]>();
      if (allMedications) {
        for (let i = 0; i < allMedications.length; i++) {
          const med = allMedications[i];
          if (med.itemCode) {
            let list = map.get(med.itemCode);
            if (!list) {
              list = [];
              map.set(med.itemCode, list);
            }
            list.push(med);
          }
        }
      }
      return map;
    }, [allMedications]);
    const { audits, loading: auditsLoading } = useAudits(10);
    const { audits: allAudits } = useAudits(10000);
    const [searchQuery, setSearchQuery] = useState('');
  const [showBrandGenericReport, setShowBrandGenericReport] = useState(false);
  const [stockFilter, setStockFilter] = useState<'all' | 'in' | 'low' | 'out'>('all');
  const [classificationFilter, setClassificationFilter] = useState<'qatari' | 'restricted' | null>(null);
  const [typeFilter, setTypeFilter] = useState<'generic' | 'brand' | null>(null);
  const [refFilter, setRefFilter] = useState<boolean>(false);
  const [expStart, setExpStart] = useState('');
  const [expEnd, setExpEnd] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showSourcingTransferOnly, setShowSourcingTransferOnly] = useState(false);
  const [sourcingReportType, setSourcingReportType] = useState<'qoh' | 'current_exp' | 'next_exp' | 'after_next_exp'>('qoh');
  const [isAdding, setIsAdding] = useState(false);
  const [isBulkMode, setIsBulkMode] = useState(false);
  const [showOracleQoh, setShowOracleQoh] = useState(false);
  const [importPhotoStrategy, setImportPhotoStrategy] = useState<'keep' | 'remove'>('keep');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [alertThreshold, setAlertThreshold] = useState<number>(90);
  const [stockAlertThreshold, setStockAlertThreshold] = useState<number>(20);
  const [showOnlyThresholdAlerts, setShowOnlyThresholdAlerts] = useState<boolean>(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [expSearchQuery, setExpSearchQuery] = useState('');
  const [expSearchMonth, setExpSearchMonth] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [bulkImportProgress, setBulkImportProgress] = useState<{current: number, total: number, stage: string} | null>(null);
  const [isBulkPhotoUploading, setIsBulkPhotoUploading] = useState(false);
  const [bulkPhotoProgress, setBulkPhotoProgress] = useState<{current: number, total: number} | null>(null);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [isResetting, setIsResetting] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translationProgress, setTranslationProgress] = useState<{current: number, total: number} | null>(null);
  const [showSyncPulse, setShowSyncPulse] = useState(false);
  const [skippedUploads, setSkippedUploads] = useState<string[]>([]);
  const [showCorrectionModal, setShowCorrectionModal] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isExportingAllDb, setIsExportingAllDb] = useState(false);
  const [appUrl, setAppUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [confirmResetActivity, setConfirmResetActivity] = useState(false);
  const [isResettingActivity, setIsResettingActivity] = useState(false);

  useEffect(() => {
    if (confirmResetActivity) {
      const timer = setTimeout(() => {
        setConfirmResetActivity(false);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [confirmResetActivity]);

  const handleResetLiveActivity = async () => {
    try {
      setIsResettingActivity(true);
      setError(null);
      const res = await fetch('/api/audits/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        }
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to reset live activity.');
      }
      setSuccess('Live Activity feed has been reset successfully.');
      setConfirmResetActivity(false);
    } catch (err: any) {
      setError(err.message || 'Reset failed.');
    } finally {
      setIsResettingActivity(false);
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setAppUrl(window.location.origin);
    }
  }, []);

  const [sseStatus, setSseStatus] = useState(() => {
    if (typeof window !== 'undefined') {
      return (window as any).__sseStatus || {
        connected: false,
        lastEventTimestamp: null,
        lastEventType: null,
        connectedAt: null,
        reconnectCount: 0
      };
    }
    return {
      connected: false,
      lastEventTimestamp: null,
      lastEventType: null,
      connectedAt: null,
      reconnectCount: 0
    };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleSseStatusChange = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) {
        setSseStatus(detail);
      }
    };

    window.addEventListener('sse-status-change', handleSseStatusChange);
    return () => {
      window.removeEventListener('sse-status-change', handleSseStatusChange);
    };
  }, []);

  const [isSendingTestSignal, setIsSendingTestSignal] = useState(false);
  const handleSendTestSignal = async () => {
    setIsSendingTestSignal(true);
    try {
      const res = await fetch('/api/sync-test-broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: 'Admin Dashboard Diagnostic Panel' })
      });
      const data = await res.json();
      if (data.success) {
        setSuccess('Diagnostic broadcast test signal sent successfully! Checking propagation...');
      } else {
        setError('Failed to broadcast diagnostic signal.');
      }
    } catch (err: any) {
      setError(`Failed to trigger broadcast test: ${err.message}`);
    } finally {
      setIsSendingTestSignal(false);
      setTimeout(() => {
        setSuccess(null);
        setError(null);
      }, 5000);
    }
  };

  const handleSourcingToggle = (type: 'qoh' | 'current_exp' | 'next_exp' | 'after_next_exp') => {
    const isCurrentlyActive = showSourcingTransferOnly && sourcingReportType === type;
    if (isCurrentlyActive) {
      setShowSourcingTransferOnly(false);
    } else {
      setStockFilter('all');
      setClassificationFilter(null);
      setTypeFilter(null);
      setRefFilter(false);
      setExpStart('');
      setExpEnd('');
      setSearchQuery('');

      setShowSourcingTransferOnly(true);
      setSourcingReportType(type);
      
      refresh(false);
      if (refreshAll) {
        refreshAll(false).catch(err => console.warn("Background refreshAll error in AdminDashboard:", err));
      }
    }
  };

  const [rearrangedReportItems, setRearrangedReportItems] = useState<any[]>(() => {
    try {
      const raw = storage.getItem('rearranged_report_last_upload');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const exportToExcel = () => {
    if (rearrangedReportItems.length === 0) return;
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'NO DATA').toUpperCase();
    
    const aoa: any[][] = [
      ['LAST UPDATE:', displayDate],
      [],
      ['Item Code', 'Item Name', 'Location', 'Original Expiry 1', 'Original Expiry 2', 'Original Expiry 3', 'Rearranged Expiry 1', 'Rearranged Expiry 2', 'Rearranged Expiry 3', 'Status']
    ];

    rearrangedReportItems.forEach(item => {
      aoa.push([
        item.itemCode,
        item.itemName,
        item.locationId.toUpperCase(),
        item.originalExp1 || '-',
        item.originalExp2 || '-',
        item.originalExp3 || '-',
        item.rearrangedExp1 || '-',
        item.rearrangedExp2 || '-',
        item.rearrangedExp3 || '-',
        item.wasRearranged ? 'Rearranged' : 'Unchanged'
      ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Rearrangement_Report");
    XLSX.writeFile(wb, `Expiration_Rearrangement_Report_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  const exportToCSV = () => {
    if (rearrangedReportItems.length === 0) return;
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'NO DATA').toUpperCase();
    const headers = ['Item Code', 'Item Name', 'Location', 'Original Expiry 1', 'Original Expiry 2', 'Original Expiry 3', 'Rearranged Expiry 1', 'Rearranged Expiry 2', 'Rearranged Expiry 3', 'Status'];
    const rows = rearrangedReportItems.map(item => [
      item.itemCode,
      item.itemName,
      item.locationId,
      item.originalExp1 || '-',
      item.originalExp2 || '-',
      item.originalExp3 || '-',
      item.rearrangedExp1 || '-',
      item.rearrangedExp2 || '-',
      item.rearrangedExp3 || '-',
      item.wasRearranged ? 'Rearranged' : 'Unchanged'
    ]);

    const csvContent = [
      `"LAST UPDATE: ${displayDate}"`,
      "",
      headers.map(h => `"${h.replace(/"/g, '""')}"`).join(','),
      ...rows.map(r => r.map(f => `"${String(f || '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Expiration_Rearrangement_Report_${format(new Date(), 'yyyy-MM-dd')}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportToPDF = () => {
    if (rearrangedReportItems.length === 0) return;
    const doc = new jsPDF() as any;
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy, hh:mm a', 'NO DATA').toUpperCase();

    doc.setFontSize(16);
    doc.text("EXPIRATION DATE REARRANGEMENT REPORT", 14, 15);
    doc.setFontSize(10);
    doc.text(`Last Updated: ${displayDate}`, 14, 22);

    const tableData = rearrangedReportItems.map(item => [
      item.itemCode,
      item.itemName.substring(0, 30) + (item.itemName.length > 30 ? '...' : ''),
      item.locationId.toUpperCase(),
      `${item.originalExp1 || '-'}\n${item.originalExp2 || '-'}\n${item.originalExp3 || '-'}`,
      `${item.rearrangedExp1 || '-'}\n${item.rearrangedExp2 || '-'}\n${item.rearrangedExp3 || '-'}`,
      item.wasRearranged ? 'Rearranged' : 'Unchanged'
    ]);

    autoTable(doc, {
      startY: 30,
      head: [['Code', 'Name', 'Location', 'Original Expiries (1/2/3)', 'Rearranged Expiries (1/2/3)', 'Status']],
      body: tableData,
      headStyles: { fillColor: [242, 125, 38] },
      alternateRowStyles: { fillColor: [245, 245, 245] },
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
      columnStyles: {
        0: { cellWidth: 'wrap' },
        1: { cellWidth: 45 },
        2: { cellWidth: 20 },
        3: { cellWidth: 40 },
        4: { cellWidth: 40 },
        5: { cellWidth: 20 }
      },
      didDrawCell: (data) => {
        if (data.section === 'body' && (data.column.index === 3 || data.column.index === 4)) {
          const color = getExpirationPDFColor(data.cell.raw as string);
          if (color) {
            doc.setFillColor(...color);
            doc.rect(data.cell.x, data.cell.y, data.cell.width, data.cell.height, 'F');
            doc.setTextColor(color[0] === 250 ? 0 : 255);
            doc.text(data.cell.text, data.cell.x + data.cell.padding('left'), data.cell.y + data.cell.height / 2 + 2);
          }
        }
      }
    });

    doc.save(`Expiration_Rearrangement_Report_${format(new Date(), 'yyyy-MM-dd')}.pdf`);
  };

  const downloadInventoryCSV = () => {
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'NO DATA').toUpperCase();
    let listToExport = [...sortedMedications];

    const now = new Date();
    const currentYVal = now.getFullYear();
    const currentMVal = now.getMonth();

    let fileSuffix = 'Stock_Transfer_Sourcing';
    let activeSourcingTitle = 'STOCK TRANSFER / SOURCING REPORT';
    let headers: string[] = [];

    const isExpirySourcing = showSourcingTransferOnly && sourcingReportType !== 'qoh';

    if (showSourcingTransferOnly) {
      if (sourcingReportType === 'current_exp') {
        const name = format(new Date(currentYVal, currentMVal, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (CURRENT MONTH - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal, 1), 'MMM_yyyy')}`;
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)'];
      } else if (sourcingReportType === 'next_exp') {
        const name = format(new Date(currentYVal, currentMVal + 1, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (NEXT MONTH - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal + 1, 1), 'MMM_yyyy')}`;
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)'];
      } else if (sourcingReportType === 'after_next_exp') {
        const name = format(new Date(currentYVal, currentMVal + 2, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (MONTH AFTER NEXT - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal + 2, 1), 'MMM_yyyy')}`;
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)'];
      } else {
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH', 'Order quantity', 'Sourcing Partners (QOH > 50% Order Qty)'];
      }
    } else {
      headers = ['Serial no.', 'Item code', 'Item name', 'Location', 'QOH', 'Min Qty', 'Max Qty', 'Exp1', 'Exp2', 'Exp3'];
    }

    const rows = listToExport.map((m, i) => {
      if (showSourcingTransferOnly) {
        if (isExpirySourcing) {
          return [
            i + 1,
            m.itemCode,
            m.itemName,
            m.qoh,
            formatExpirationDate(m.expiration1) || '-',
            getSourcingLocationsText(m.itemCode, m.qoh, sourcingReportType)
          ];
        } else {
          const oQty = calculateOrder(m, 1);
          return [
            i + 1,
            m.itemCode,
            m.itemName,
            m.qoh,
            oQty,
            getSourcingLocationsText(m.itemCode, oQty, 'qoh')
          ];
        }
      } else {
        return [
          i + 1,
          m.itemCode,
          m.itemName,
          PHARMACY_NAMES[m.locationId] || m.locationId,
          m.qoh,
          m.minQty || 0,
          m.maxQty || 0,
          formatExpirationDate(m.expiration1) || '-',
          formatExpirationDate(m.expiration2) || '-',
          formatExpirationDate(m.expiration3) || '-'
        ];
      }
    });

    const csvContent = [
      `"${activeSourcingTitle.toUpperCase()} - LAST UPDATE: ${displayDate}"`,
      "",
      headers.map(h => `"${h.replace(/"/g, '""')}"`).join(','),
      ...rows.map(r => r.map(f => `"${String(f || '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${showSourcingTransferOnly ? fileSuffix : 'Medication_Inventory'}_${PHARMACY_NAMES[selectedLocation]?.replace(/\s+/g, '_')}_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadInventoryExcel = () => {
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'NO DATA').toUpperCase();
    let listToExport = [...sortedMedications];

    const now = new Date();
    const currentYVal = now.getFullYear();
    const currentMVal = now.getMonth();

    let fileSuffix = 'Stock_Transfer_Sourcing';
    let activeSourcingTitle = 'STOCK TRANSFER / SOURCING REPORT';
    let headers: string[] = [];

    const isExpirySourcing = showSourcingTransferOnly && sourcingReportType !== 'qoh';

    if (showSourcingTransferOnly) {
      if (sourcingReportType === 'current_exp') {
        const name = format(new Date(currentYVal, currentMVal, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (CURRENT MONTH - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal, 1), 'MMM_yyyy')}`;
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)'];
      } else if (sourcingReportType === 'next_exp') {
        const name = format(new Date(currentYVal, currentMVal + 1, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (NEXT MONTH - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal + 1, 1), 'MMM_yyyy')}`;
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)'];
      } else if (sourcingReportType === 'after_next_exp') {
        const name = format(new Date(currentYVal, currentMVal + 2, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (MONTH AFTER NEXT - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal + 2, 1), 'MMM_yyyy')}`;
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)'];
      } else {
        headers = ['Serial no.', 'Item code', 'Item name', 'QOH', 'Order quantity', 'Sourcing Partners (QOH > 50% Order Qty)'];
      }
    } else {
      headers = ['Serial no.', 'Item code', 'Item name', 'Location', 'QOH', 'Min Qty', 'Max Qty', 'Exp1', 'Exp2', 'Exp3'];
    }

    const aoa: any[][] = [
      ['REPORT:', activeSourcingTitle],
      ['LAST UPDATE:', displayDate],
      []
    ];
    
    aoa.push(headers);
 
    listToExport.forEach((m, i) => {
      if (showSourcingTransferOnly) {
        if (isExpirySourcing) {
          aoa.push([
            i + 1,
            m.itemCode,
            m.itemName,
            m.qoh,
            formatExpirationDate(m.expiration1) || '-',
            getSourcingLocationsText(m.itemCode, m.qoh, sourcingReportType)
          ]);
        } else {
          const oQty = calculateOrder(m, 1);
          aoa.push([
            i + 1,
            m.itemCode,
            m.itemName,
            m.qoh,
            oQty,
            getSourcingLocationsText(m.itemCode, oQty, 'qoh')
          ]);
        }
      } else {
        aoa.push([
          i + 1,
          m.itemCode,
          m.itemName,
          PHARMACY_NAMES[m.locationId] || m.locationId,
          m.qoh,
          m.minQty || 0,
          m.maxQty || 0,
          formatExpirationDate(m.expiration1) || '-',
          formatExpirationDate(m.expiration2) || '-',
          formatExpirationDate(m.expiration3) || '-'
        ]);
      }
    });
 
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory_Report");
    XLSX.writeFile(wb, `${showSourcingTransferOnly ? fileSuffix : 'Medication_Inventory'}_${PHARMACY_NAMES[selectedLocation]?.replace(/\s+/g, '_')}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };
 
  const downloadInventoryPDF = () => {
    let listToExport = [...sortedMedications];
    const doc = new jsPDF() as any;

    const now = new Date();
    const currentYVal = now.getFullYear();
    const currentMVal = now.getMonth();

    let fileSuffix = 'Stock_Transfer_Sourcing';
    let activeSourcingTitle = 'STOCK TRANSFER / SOURCING REPORT';
    let headers: string[][] = [];

    const isExpirySourcing = showSourcingTransferOnly && sourcingReportType !== 'qoh';

    if (showSourcingTransferOnly) {
      if (sourcingReportType === 'current_exp') {
        const name = format(new Date(currentYVal, currentMVal, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (CURRENT MONTH - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal, 1), 'MMM_yyyy')}`;
        headers = [['S.No', 'Item Code', 'Item Name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)']];
      } else if (sourcingReportType === 'next_exp') {
        const name = format(new Date(currentYVal, currentMVal + 1, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (NEXT MONTH - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal + 1, 1), 'MMM_yyyy')}`;
        headers = [['S.No', 'Item Code', 'Item Name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)']];
      } else if (sourcingReportType === 'after_next_exp') {
        const name = format(new Date(currentYVal, currentMVal + 2, 1), 'MMMM yyyy').toUpperCase();
        activeSourcingTitle = `EXPIRY SOURCING PLAN (MONTH AFTER NEXT - ${name})`;
        fileSuffix = `Expiry_Sourcing_${format(new Date(currentYVal, currentMVal + 2, 1), 'MMM_yyyy')}`;
        headers = [['S.No', 'Item Code', 'Item Name', 'QOH (Exp)', 'Exp 1', 'Sourcing Partners (Stock with Better Expiry)']];
      } else {
        headers = [['S.No', 'Item Code', 'Item Name', 'QOH', 'Order Qty', 'Sourcing Partners (QOH > 50%)']];
      }
    } else {
      headers = [['S.No', 'Item Code', 'Item Name', 'Location', 'QOH', 'Min', 'Max', 'Exp 1']];
    }
     
    doc.setFontSize(14);
    doc.text(activeSourcingTitle, 14, 15);
    doc.setFontSize(10);
    doc.text(`Location: ${PHARMACY_NAMES[selectedLocation]}`, 14, 22);
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy, hh:mm a', 'NO DATA').toUpperCase();
    doc.text(`Last Updated: ${displayDate}`, 14, 27);
 
    const tableData = listToExport.map((m, i) => {
      if (showSourcingTransferOnly) {
        if (isExpirySourcing) {
          return [
            i + 1,
            m.itemCode,
            m.itemName,
            formatNumber(m.qoh),
            formatExpirationDate(m.expiration1) || '-',
            getSourcingLocationsText(m.itemCode, m.qoh, sourcingReportType)
          ];
        } else {
          const oQty = calculateOrder(m, 1);
          return [
            i + 1,
            m.itemCode,
            m.itemName,
            formatNumber(m.qoh),
            formatNumber(oQty),
            getSourcingLocationsText(m.itemCode, oQty, 'qoh')
          ];
        }
      } else {
        return [
          i + 1,
          m.itemCode,
          m.itemName,
          (PHARMACY_NAMES[m.locationId] || m.locationId).replace('Aw-', ''),
          formatNumber(m.qoh),
          formatNumber(m.minQty || 0),
          formatNumber(m.maxQty || 0),
          formatExpirationDate(m.expiration1) || '-'
        ];
      }
    });
 
    autoTable(doc, {
      startY: 34,
      head: headers,
      body: tableData,
      headStyles: { fillColor: showSourcingTransferOnly ? [16, 185, 129] : [242, 125, 38] },
      alternateRowStyles: { fillColor: [245, 245, 245] },
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
      columnStyles: showSourcingTransferOnly ? (isExpirySourcing ? {
        0: { cellWidth: 10 },
        1: { cellWidth: 'wrap' },
        2: { cellWidth: 50 },
        3: { cellWidth: 15 },
        4: { cellWidth: 20 },
        5: { cellWidth: 65 }
      } : {
        0: { cellWidth: 10 },
        1: { cellWidth: 'wrap' },
        2: { cellWidth: 55 },
        3: { cellWidth: 15 },
        4: { cellWidth: 15 },
        5: { cellWidth: 65 }
      }) : {
        0: { cellWidth: 10 },
        1: { cellWidth: 'wrap' },
        2: { cellWidth: 55 },
        3: { cellWidth: 32 },
        4: { cellWidth: 15 },
        5: { cellWidth: 12 },
        6: { cellWidth: 12 },
        7: { cellWidth: 22 }
      },
      didDrawCell: (data) => {
        const targetIndex = showSourcingTransferOnly ? (isExpirySourcing ? 4 : -1) : 7;
        if (targetIndex !== -1 && data.section === 'body' && data.column.index === targetIndex) {
          const color = getExpirationPDFColor(data.cell.raw as string);
          if (color) {
            doc.setFillColor(...color);
            doc.rect(data.cell.x, data.cell.y, data.cell.width, data.cell.height, 'F');
            doc.setTextColor(color[0] === 250 ? 0 : 255);
            doc.text(data.cell.text, data.cell.x + data.cell.padding('left'), data.cell.y + data.cell.height / 2 + 2);
          }
        }
      }
    });
 
    doc.save(`${showSourcingTransferOnly ? fileSuffix : 'Medication_Inventory'}_${PHARMACY_NAMES[selectedLocation]?.replace(/\s+/g, '_')}_${format(new Date(), 'yyyy-MM-dd')}.pdf`);
  };

  // --- BULK FULL LOCATION EXPORT FUNCTIONS ---
  
  const getFullLocationMeds = (loc: PharmacyLocation) => {
    return (allMedications || []).filter(m => m.locationId === loc);
  };

  const downloadFullLocationCSV = (loc: PharmacyLocation) => {
    const listToExport = getFullLocationMeds(loc);
    const locName = PHARMACY_NAMES[loc];
    const locNameSuffix = locName.replace(/\s+/g, '_');
    
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'NO DATA').toUpperCase();
    const headers = ['Serial no.', 'Item code', 'Item name', 'Location', 'QOH', 'Min Qty', 'Max Qty', 'Exp1', 'Exp2', 'Exp3'];

    const rows = listToExport.map((m, i) => [
      i + 1,
      m.itemCode,
      m.itemName,
      locName,
      m.qoh,
      m.minQty || 0,
      m.maxQty || 0,
      formatExpirationDate(m.expiration1) || '-',
      formatExpirationDate(m.expiration2) || '-',
      formatExpirationDate(m.expiration3) || '-'
    ]);

    const csvContent = [
      `"FULL PHARMACY DATA - ${locName.toUpperCase()} - LAST UPDATE: ${displayDate}"`,
      "",
      headers.map(h => `"${h.replace(/"/g, '""')}"`).join(','),
      ...rows.map(r => r.map(f => `"${String(f || '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Full_Inventory_${locNameSuffix}_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadFullLocationExcel = (loc: PharmacyLocation) => {
    const listToExport = getFullLocationMeds(loc);
    const locName = PHARMACY_NAMES[loc];
    const locNameSuffix = locName.replace(/\s+/g, '_');
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'NO DATA').toUpperCase();

    const headers = ['Serial no.', 'Item code', 'Item name', 'Location', 'QOH', 'Min Qty', 'Max Qty', 'Exp1', 'Exp2', 'Exp3'];
    const aoa: any[][] = [
      ['REPORT:', `FULL PHARMACY DATA - ${locName.toUpperCase()}`],
      ['LAST UPDATE:', displayDate],
      []
    ];
    
    aoa.push(headers);
    listToExport.forEach((m, i) => {
      aoa.push([
        i + 1,
        m.itemCode,
        m.itemName,
        locName,
        m.qoh,
        m.minQty || 0,
        m.maxQty || 0,
        formatExpirationDate(m.expiration1) || '-',
        formatExpirationDate(m.expiration2) || '-',
        formatExpirationDate(m.expiration3) || '-'
      ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, locNameSuffix.replace(/[\\*?:/[\]]/g, '_').substring(0, 31)); // sheet names are limited to 31 chars and no special chars
    XLSX.writeFile(wb, `Full_Inventory_${locNameSuffix}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  const downloadFullLocationPDF = (loc: PharmacyLocation) => {
    const listToExport = getFullLocationMeds(loc);
    const locName = PHARMACY_NAMES[loc];
    const locNameSuffix = locName.replace(/\s+/g, '_');
    const doc = new jsPDF() as any;

    const headers = [['S.No', 'Item Code', 'Item Name', 'Location', 'QOH', 'Min', 'Max', 'Exp 1']];
    
    doc.setFontSize(14);
    doc.text(`FULL PHARMACY DATA - ${locName.toUpperCase()}`, 14, 15);
    doc.setFontSize(10);
    doc.text(`Location: ${locName}`, 14, 22);
    const displayDate = formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy, hh:mm a', 'NO DATA').toUpperCase();
    doc.text(`Last Updated: ${displayDate}`, 14, 27);

    const tableData = listToExport.map((m, i) => [
      i + 1,
      m.itemCode,
      m.itemName,
      locName.replace('Aw-', ''),
      formatNumber(m.qoh),
      formatNumber(m.minQty || 0),
      formatNumber(m.maxQty || 0),
      formatExpirationDate(m.expiration1) || '-'
    ]);

    autoTable(doc, {
      startY: 34,
      head: headers,
      body: tableData,
      headStyles: { fillColor: [242, 125, 38] },
      alternateRowStyles: { fillColor: [245, 245, 245] },
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 'wrap' },
        2: { cellWidth: 55 },
        3: { cellWidth: 32 },
        4: { cellWidth: 15 },
        5: { cellWidth: 12 },
        6: { cellWidth: 12 },
        7: { cellWidth: 22 }
      },
      didDrawCell: (data) => {
        if (data.column.index === 7 && data.section === 'body') {
          const color = getExpirationPDFColor(data.cell.raw as string);
          if (color) {
            doc.setFillColor(...color);
            doc.rect(data.cell.x, data.cell.y, data.cell.width, data.cell.height, 'F');
            doc.setTextColor(color[0] === 250 ? 0 : 255);
            doc.text(data.cell.text, data.cell.x + data.cell.padding('left'), data.cell.y + data.cell.height / 2 + 2);
          }
        }
      }
    });

    doc.save(`Full_Inventory_${locNameSuffix}_${format(new Date(), 'yyyy-MM-dd')}.pdf`);
  };

  const downloadAllLocationsCSV = async () => {
    const locs = [PharmacyLocation.ADULT, PharmacyLocation.PEDIATRIC, PharmacyLocation.MESAIEED].filter(
      loc => !(isMesaieedHidden && loc === PharmacyLocation.MESAIEED)
    );
    for (let i = 0; i < locs.length; i++) {
      downloadFullLocationCSV(locs[i]);
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  };

  const downloadAllLocationsExcel = async () => {
    const locs = [PharmacyLocation.ADULT, PharmacyLocation.PEDIATRIC, PharmacyLocation.MESAIEED].filter(
      loc => !(isMesaieedHidden && loc === PharmacyLocation.MESAIEED)
    );
    for (let i = 0; i < locs.length; i++) {
      downloadFullLocationExcel(locs[i]);
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  };

  const downloadAllLocationsPDF = async () => {
    const locs = [PharmacyLocation.ADULT, PharmacyLocation.PEDIATRIC, PharmacyLocation.MESAIEED].filter(
      loc => !(isMesaieedHidden && loc === PharmacyLocation.MESAIEED)
    );
    for (let i = 0; i < locs.length; i++) {
      downloadFullLocationPDF(locs[i]);
      await new Promise(resolve => setTimeout(resolve, 350));
    }
  };

  const downloadCompleteDatabaseExcel = async () => {
    setIsExportingAllDb(true);
    setSuccess(null);
    setError(null);
    try {
      // 1. Fetch Medications
      let medsList: Medication[] = [];
      const cloudAvailable = await ensureCloudAvailabilityChecked();
      if (cloudAvailable && db && !isLocalFallbackActive()) {
        try {
          const snap = await getDocs(collection(db, 'medications'));
          snap.forEach(docSnap => {
            medsList.push({ id: docSnap.id, ...docSnap.data() } as Medication);
          });
        } catch (err) {
          if (isFallbackFirestoreError(err)) {
            activateLocalFallback('admin_export_meds_fallback', isQuotaExceededError(err));
            medsList = await sharedDb.getMedications();
          } else {
            throw err;
          }
        }
      } else {
        medsList = await sharedDb.getMedications();
      }
      if (medsList.length === 0 && allMedications && allMedications.length > 0) {
        medsList = allMedications;
      }

      // 2. Fetch Audits
      let auditsList: any[] = [];
      if (cloudAvailable && db && !isLocalFallbackActive()) {
        try {
          const snap = await getDocs(collection(db, 'inventory_audits'));
          snap.forEach(docSnap => {
            auditsList.push({ id: docSnap.id, ...docSnap.data() });
          });
        } catch (err) {
          if (isFallbackFirestoreError(err)) {
            activateLocalFallback('admin_export_audits_fallback', isQuotaExceededError(err));
            auditsList = await sharedDb.getAudits();
          } else {
            throw err;
          }
        }
      } else {
        auditsList = await sharedDb.getAudits();
      }
      
      // Sort audits descending by date
      auditsList.sort((a, b) => {
        const timeA = a.auditedAt ? (typeof a.auditedAt.toDate === 'function' ? a.auditedAt.toDate().getTime() : new Date(a.auditedAt).getTime()) : 0;
        const timeB = b.auditedAt ? (typeof b.auditedAt.toDate === 'function' ? b.auditedAt.toDate().getTime() : new Date(b.auditedAt).getTime()) : 0;
        return timeB - timeA;
      });

      // 3. Fetch Mismatch Rules / Pharmacists
      let paramsList: any[] = [];
      let pharmaList: any[] = [];
      try {
        const res = await fetch('/api/entry-mistakes/db');
        if (res.ok) {
          const data = await res.json();
          paramsList = data.parameters || [];
          pharmaList = data.pharmacists || [];
        }
      } catch (e) {
        console.warn("Error fetching entry mistakes parameters", e);
      }

      // 4. Fetch Workload Records
      let workloadList: any[] = [];
      try {
        const res = await fetch('/api/workload-records?all=true');
        if (res.ok) {
          const data = await res.json();
          workloadList = data.records || [];
        }
      } catch (e) {
        console.warn("Error fetching workload records", e);
      }

      // 5. Fetch Global Mistakes Storage
      let mistakesList: any[] = [];
      try {
        const res = await fetch('/api/application-storage');
        if (res.ok) {
          mistakesList = await res.json();
        }
      } catch (e) {
        console.warn("Error fetching global mistakes", e);
      }

      // 6. Fetch Duty Rosters
      let rostersList: any[] = [];
      try {
        const res = await fetch('/api/rosters');
        if (res.ok) {
          rostersList = await res.json();
        }
      } catch (e) {
        console.warn("Error fetching duty rosters", e);
      }

      // Create new workbook
      const wb = XLSX.utils.book_new();

      // --- SHEET 1: Medications ---
      const medHeaders = [
        'ID', 'Item Code', 'Item Name', 'Generic Name', 'Pharmacy Location ID', 'Pharmacy Location Name', 
        'QOH', 'Min Qty', 'Max Qty', 'Consumption', 'Average Cost', 'Total Value', 'Sourcing Transfer (To)', 'Is Refrigerated',
        'Expiration 1', 'Expiration 2', 'Expiration 3', 'Original Expiry 1', 'Original Expiry 2', 'Original Expiry 3',
        'Qatari Classification', 'Restricted Status', 
        'Indications (En)', 'Indications (Ar)', 'Indications (Hi)', 'Indications (Ur)', 'Indications (Ml)', 'Indications (Bn)', 'Indications (Tl)',
        'Is Rearranged', 'Last Updated At', 'Updated By'
      ];
      const medRows = medsList.map(m => [
        m.id || '',
        m.itemCode || '',
        m.itemName || '',
        m.generic || '-',
        m.locationId || '',
        PHARMACY_NAMES[m.locationId as PharmacyLocation] || m.locationId || '',
        m.qoh !== undefined ? m.qoh : 0,
        m.minQty || 0,
        m.maxQty || 0,
        m.consumption || 0,
        m.averageCost !== undefined ? m.averageCost : 0,
        m.totalValue !== undefined ? m.totalValue : 0,
        m.to || '-',
        m.isRefrigerated ? 'Yes' : 'No',
        formatExpirationDate(m.expiration1) || '-',
        formatExpirationDate(m.expiration2) || '-',
        formatExpirationDate(m.expiration3) || '-',
        formatExpirationDate(m.originalExp1) || '-',
        formatExpirationDate(m.originalExp2) || '-',
        formatExpirationDate(m.originalExp3) || '-',
        m.qatari || 'Non-Qatari',
        m.restriction || 'Standard',
        m.enIndications || '-',
        m.arIndications || '-',
        m.hiIndications || '-',
        m.urIndications || '-',
        m.mlIndications || '-',
        m.bnIndications || '-',
        m.tlIndications || '-',
        m.wasRearranged ? 'Yes' : 'No',
        m.lastUpdatedAt || m.addedAt || '-',
        m.updatedBy || '-'
      ]);
      const wsMeds = XLSX.utils.aoa_to_sheet([medHeaders, ...medRows]);
      XLSX.utils.book_append_sheet(wb, wsMeds, "Inventory_Medications");

      // --- SHEET 2: Audit Logs ---
      const auditHeaders = [
        'Audit ID', 'Item Code', 'Item Name', 'Location ID', 'Location Name', 
        'Physical Count', 'Recorded QOH', 'Variance', 'Audited At', 'Audited By'
      ];
      const auditRows = auditsList.map(a => {
        let auditDateStr = '-';
        if (a.auditedAt) {
          if (typeof a.auditedAt.toDate === 'function') {
            auditDateStr = format(a.auditedAt.toDate(), 'yyyy-MM-dd HH:mm:ss');
          } else {
            auditDateStr = format(new Date(a.auditedAt), 'yyyy-MM-dd HH:mm:ss');
          }
        }
        return [
          a.id || '',
          a.itemCode || '',
          a.itemName || '',
          a.locationId || '',
          PHARMACY_NAMES[a.locationId as PharmacyLocation] || a.locationId || '',
          a.physicalCount !== undefined ? a.physicalCount : 0,
          a.recordedQoh !== undefined ? a.recordedQoh : 0,
          a.variance !== undefined ? a.variance : 0,
          auditDateStr,
          a.auditedBy || 'System'
        ];
      });
      const wsAudits = XLSX.utils.aoa_to_sheet([auditHeaders, ...auditRows]);
      XLSX.utils.book_append_sheet(wb, wsAudits, "Inventory_Audits");

      // --- SHEET 3: Mismatch Parameters ---
      const paramHeaders = ['Pharmacy Location', 'Item Number', 'Label Description', 'Allowed Quantities'];
      const paramRows = paramsList.map(p => [
        p.pharmacyLocation || '',
        p.itemNumber || '',
        p.labelDescription || '',
        Array.isArray(p.allowedQuantities) ? p.allowedQuantities.join(', ') : String(p.allowedQuantities || '')
      ]);
      const wsParams = XLSX.utils.aoa_to_sheet([paramHeaders, ...paramRows]);
      XLSX.utils.book_append_sheet(wb, wsParams, "Mismatch_Parameters");

      // --- SHEET 4: Pharmacists List ---
      const pharmaHeaders = ['Employee Name', 'Username / Initials'];
      const pharmaRows = pharmaList.map(p => [
        p.pharmacistName || '',
        p.username || ''
      ]);
      const wsPharma = XLSX.utils.aoa_to_sheet([pharmaHeaders, ...pharmaRows]);
      XLSX.utils.book_append_sheet(wb, wsPharma, "Pharmacists_Roster");

      // --- SHEET 5: Workload Records ---
      const workloadHeaders = [
        'Action Date & Time', 'Facility - Order', 'Nursing Location - Order', 'Encounter Type',
        'MRN- Organization', 'Person Name- Full', 'Sex', 'Nationality', 'Age- Years (Visit)',
        'Physician - Ordering', 'Pharmacy Location', 'Dispense Event Type', 'Action Type',
        'Item Number', 'Label Description', 'Action Personnel - Pharmacy', 'Is Mismatch', 'Remarks'
      ];
      const workloadRows = workloadList.map(rec => [
        rec.actionDateTime || '',
        rec.facilityOrder || '',
        rec.nursingLocationOrder || '',
        rec.encounterType || '',
        rec.mrnOrganization || '',
        rec.personNameFull || '',
        rec.sex || '',
        rec.nationality || '',
        rec.ageYearsVisit || '',
        rec.physicianOrdering || '',
        rec.pharmacyLocation || '',
        rec.dispenseEventType || '',
        rec.actionType || '',
        rec.itemNumber || '',
        rec.labelDescription || '',
        rec.actionPersonnelPharmacy || '',
        rec.isMismatch ? 'Yes' : 'No',
        Array.isArray(rec.reasons) ? rec.reasons.join('; ') : (rec.reasons || '')
      ]);
      const wsWorkload = XLSX.utils.aoa_to_sheet([workloadHeaders, ...workloadRows]);
      XLSX.utils.book_append_sheet(wb, wsWorkload, "Workload_Analysis");

      // --- SHEET 6: Global Mistakes Storage ---
      const mistakesHeaders = [
        'Action Personnel', 'Action Date & Time', 'MRN- Organization', 'Patient Full Name',
        'Sex', 'Nationality', 'Pharmacy Location', 'Action Type', 'Item Number',
        'Label Description', 'Quantity', 'Mismatch Discrepancies', 'Database Storage Timestamp'
      ];
      const mistakesRows = mistakesList.map(item => [
        item.actionPersonnelPharmacy || 'N/A',
        item.actionDateTime || 'N/A',
        item.mrnOrganization || 'N/A',
        item.personNameFull || 'N/A',
        item.sex || 'N/A',
        item.nationality || 'N/A',
        item.pharmacyLocation || 'N/A',
        item.actionType || 'N/A',
        item.itemNumber || 'N/A',
        item.labelDescription || 'N/A',
        item.dispenseQuantity || '0',
        Array.isArray(item.reasons) ? item.reasons.join('; ') : (item.reasons || 'N/A'),
        item.savedAt ? new Date(item.savedAt).toLocaleString() : 'N/A'
      ]);
      const wsMistakes = XLSX.utils.aoa_to_sheet([mistakesHeaders, ...mistakesRows]);
      XLSX.utils.book_append_sheet(wb, wsMistakes, "Global_Mistakes_Storage");

      // --- SHEET 7: Duty Rosters ---
      const rosterHeaders = [
        'Roster Month', 'Roster ID', 'Date', 'Day', 'Pharmacist Name',
        'Shift', 'Pharmacy/Duty Location', 'Notes', 'Roster Source File', 'Uploaded At'
      ];
      const rosterRows: any[] = [];
      rostersList.forEach(r => {
        if (r.entries && Array.isArray(r.entries)) {
          r.entries.forEach((e: any) => {
            rosterRows.push([
              r.month || '',
              r.id || '',
              e.date || '',
              e.day || '',
              e.pharmacistName || '',
              e.shift || '',
              e.location || '',
              e.notes || '',
              r.filename || '',
              r.uploadedAt || ''
            ]);
          });
        }
      });
      const wsRoster = XLSX.utils.aoa_to_sheet([rosterHeaders, ...rosterRows]);
      XLSX.utils.book_append_sheet(wb, wsRoster, "Duty_Rosters");

      // --- SHEET 8: Database Metadata Info ---
      const metaHeaders = ['Database Key / Parameter', 'Value'];
      const metaRows = [
        ['Database Export Host', window.location.origin],
        ['Database Storage Engine', db ? 'Firebase Firestore (Cloud)' : 'Server Storage (Local Disk JSON)'],
        ['Export Timestamp (UTC)', new Date().toISOString()],
        ['Export Local Time', format(new Date(), 'EEEE, dd-MM-yyyy hh:mm a')],
        ['Total Medications Records', medsList.length],
        ['Total Audits/Variances logged', auditsList.length],
        ['Total Mismatch Parameters configured', paramsList.length],
        ['Total Pharmacists registered', pharmaList.length],
        ['Total Workload Records', workloadList.length],
        ['Total Discovered Mistakes logged', mistakesList.length],
        ['Total Duty Rosters loaded', rostersList.length],
        ['Mesaieed OPD Pharmacy Hidden state', isMesaieedHidden ? 'Hidden' : 'Visible'],
        ['Last System Update timestamp', lastUpdate || 'N/A']
      ];
      const wsMeta = XLSX.utils.aoa_to_sheet([metaHeaders, ...metaRows]);
      XLSX.utils.book_append_sheet(wb, wsMeta, "Database_Metadata");

      // Save workbook to file
      XLSX.writeFile(wb, `App_Database_Full_Export_${format(new Date(), 'yyyy-MM-dd_HHmmss')}.xlsx`);
      setSuccess("Application Database fully compiled and downloaded successfully!");
    } catch (err: any) {
      console.error(err);
      setError(`Failed to compile application database export: ${err.message || err}`);
    } finally {
      setIsExportingAllDb(false);
    }
  };

  const handleRefreshExpirationReport = async () => {
    setIsScanning(true);
    let targetMeds: Medication[] = [];

    try {
      // Direct fresh fetch to avoid any stale state closures
      const cloudAvailable = await ensureCloudAvailabilityChecked();
      if (cloudAvailable && db && !isLocalFallbackActive()) {
        const snapshot = await getDocs(collection(db, 'medications'));
        const cloudMeds: Medication[] = [];
        snapshot.forEach(docSnap => {
          cloudMeds.push({ id: docSnap.id, ...docSnap.data() } as Medication);
        });
        targetMeds = cloudMeds;
      } else {
        targetMeds = await sharedDb.getMedications();
      }
    } catch (e) {
      if (isFallbackFirestoreError(e)) {
        activateLocalFallback('admin_expiration_scan_fallback', isQuotaExceededError(e));
      }
      console.warn("Failed to fetch medications directly for scan, using local fallback:", e);
      try {
        targetMeds = await sharedDb.getMedications();
      } catch {
        targetMeds = allMedications || [];
      }
    }

    const tempReportList: any[] = [];
    const updatesList: { id: string; data: Partial<Medication> }[] = [];
    
    targetMeds.forEach(med => {
      const origExp1 = (med.originalExp1 !== undefined ? med.originalExp1 : med.expiration1) || '';
      const origExp2 = (med.originalExp2 !== undefined ? med.originalExp2 : med.expiration2) || '';
      const origExp3 = (med.originalExp3 !== undefined ? med.originalExp3 : med.expiration3) || '';

      const wasRearrangedOnTheFly = false;
    });

    // Write corrections back to DB if any abnormalities were detected
    if (updatesList.length > 0) {
      try {
        await medicationOps.bulkUpdate(updatesList);
        console.log(`Scan active: auto-corrected and updated ${updatesList.length} items with duplicates or sorting issues in the database.`);
      } catch (err) {
        console.warn("Failed to write scan corrections to database:", err);
      }
    }

    setRearrangedReportItems(tempReportList);
    try {
      storage.setItem('rearranged_report_last_upload', JSON.stringify(tempReportList));
    } catch (e) {
      console.warn('Failed to save rearrangement report to localStorage:', e);
    }
    
    // Explicitly refresh hooks to update UI with latest loaded values
    try {
      if (refreshAll) await refreshAll();
      if (refresh) await refresh();
    } catch (refreshErr) {
      console.warn("Refresh post-scan warning:", refreshErr);
    }

    setIsScanning(false);
  };

   const [selectedMedForEdit, setSelectedMedForEdit] = useState<Medication | null>(null);
  const [selectedMedForLinks, setSelectedMedForLinks] = useState<Medication | null>(null);
  const [selectedMedForLookup, setSelectedMedForLookup] = useState<Medication | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  const getOtherLocationsAvailability = (itemCode: string, currentLocationId: PharmacyLocation, showQoh: boolean) => {
    const list = medicationsByItemCode.get(itemCode) || [];
    const matches = list.filter(m => m.locationId !== currentLocationId);
    const otherLocs = [PharmacyLocation.ADULT, PharmacyLocation.PEDIATRIC, PharmacyLocation.MESAIEED]
      .filter(loc => loc !== currentLocationId);

    return otherLocs.map(loc => {
      const match = matches.find(m => m.locationId === loc);
      const qoh = match ? match.qoh : 0;
      const name = loc === PharmacyLocation.ADULT ? 'Adult' : loc === PharmacyLocation.PEDIATRIC ? 'Pediatric' : 'Mesaieed';
      
      let label = '';
      let badgeClass = '';

      if (!match) {
        label = `${name}: Not In The List`;
        badgeClass = 'bg-stone-50 text-[#141414]/30 border border-stone-200/40';
      } else if (qoh > 0) {
        if (showQoh) {
          label = `${name}: ${qoh}`;
        } else {
          label = `${name}: Available`;
        }
        badgeClass = 'bg-emerald-50 text-emerald-700 border border-emerald-100';
      } else {
        label = `${name}: Out of Stock`;
        badgeClass = 'bg-red-50 text-red-700 border border-red-100';
      }

      return (
        <span key={loc} className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold ${badgeClass}`}>
          {label}
        </span>
      );
    });
  };
  
  const [isCapturing, setIsCapturing] = useState(false);
  const [isDirectRowCamera, setIsDirectRowCamera] = useState(false);
  const [isStreamActive, setIsStreamActive] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 400;
        const scaleSize = MAX_WIDTH / img.width;
        canvas.width = MAX_WIDTH;
        canvas.height = img.height * scaleSize;

        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        setForm(prev => ({ ...prev, imageUrl: dataUrl }));
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError("Your browser does not support camera access or you are in an insecure context. IMPORTANT: In the AI Studio preview, browsers block camera access inside iframes. You MUST click 'Open in New Tab' (top right icon) for the camera to work.");
      return;
    }
    setError(null);
    
    try {
      // In Safari, it's CRITICAL to call getUserMedia as close to the user gesture as possible
      // and before any major DOM changes that might trip its "security context" checks.
      const constraints: MediaStreamConstraints = {
        video: { 
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err: any) {
        console.warn("Initial camera request failed, trying fallback:", err.name);
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      cameraStreamRef.current = stream;
      setIsCapturing(true);

      // Attachment logic moved to a more reliable pattern using requestAnimationFrame
      const tryAttach = () => {
        if (videoRef.current && cameraStreamRef.current) {
          const video = videoRef.current;
          video.srcObject = cameraStreamRef.current;
          
          // Force attributes for Safari
          video.setAttribute('playsinline', 'true');
          video.setAttribute('webkit-playsinline', 'true');
          video.muted = true;
          
          video.play()
            .then(() => {
              setIsStreamActive(true);
              console.log("Safari: Native play success");
            })
            .catch(e => {
              console.warn("Safari: Autoplay blocked, showing overlay:", e);
              // The "TAP TO START" overlay is already handled by state
            });
        } else if (isCapturing) {
          requestAnimationFrame(tryAttach);
        }
      };
      
      requestAnimationFrame(tryAttach);

    } catch (err: any) {
      console.error("Camera Error details:", err);
      let msg = "Could not access camera.";
      const errorName = err.name || '';
      const errorMessage = (err.message || '').toLowerCase();

      if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError' || errorMessage.includes('denied') || errorMessage.includes('not allowed')) {
        msg = "Camera access BLOCKED. In Safari, you may need to: 1. Click 'Open in New Tab' (top right icon). 2. Click the AA icon in address bar -> 'Settings for This Website' -> Camera -> 'Allow'. 3. Refresh.";
      } else {
        msg = `Camera Error: ${err.message || 'Initialization failed'}`;
      }
      
      setError(msg);
      setIsCapturing(false);
      stopCamera();
    }
  };

  const stopCamera = () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach(track => track.stop());
      cameraStreamRef.current = null;
    }
    setIsStreamActive(false);
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCapturing(false);
    setCapturedImage(null);
    if (isDirectRowCamera) {
      setEditingId(null);
      setIsDirectRowCamera(false);
    }
  };

  useEffect(() => {
    return () => {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach(track => track.stop());
        cameraStreamRef.current = null;
      }
    };
  }, []);

  const capturePhoto = () => {
    if (videoRef.current && canvasRef.current) {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      
      // Resize
      const resizeCanvas = document.createElement('canvas');
      const MAX_WIDTH = 400;
      const scaleSize = MAX_WIDTH / canvas.width;
      resizeCanvas.width = MAX_WIDTH;
      resizeCanvas.height = canvas.height * scaleSize;
      const resizeCtx = resizeCanvas.getContext('2d');
      resizeCtx?.drawImage(canvas, 0, 0, resizeCanvas.width, resizeCanvas.height);

      const dataUrl = resizeCanvas.toDataURL('image/jpeg', 0.7);
      setCapturedImage(dataUrl);
    }
  };

  useEffect(() => {
    if (isCapturing) {
      startCamera();
    } else {
      stopCamera();
    }
  }, [isCapturing]);

  useEffect(() => {
    // Sign in anonymously for Firestore rules that might require a UID
    if (auth && !auth.currentUser) {
      signInAnonymously(auth).catch(err => {
        console.warn("Anonymous sign-in failed:", err);
      });
    }
  }, []);

  const [editMin, setEditMin] = useState<string>('');
  const [editMax, setEditMax] = useState<string>('');
  const [isUpdating, setIsUpdating] = useState(false);
  const [sortField, setSortField] = useState<string>('itemName');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bulkPhotoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Mini stats refresh or other side effects if needed
  }, []);

  const handleUpdatePortalPass = async (portal: 'pharmacist' | 'order') => {
    // Function removed
  };

  // Auto-dismiss alerts
  useEffect(() => {
    if (success || error) {
      const timer = setTimeout(() => {
        setSuccess(null);
        setError(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [success, error]);

  // Form state for new/edit
  const [form, setForm] = useState<Partial<Medication>>({
    itemCode: '',
    itemName: '',
    qoh: 0,
    minQty: 0,
    maxQty: 0,
    generic: '',
    expiration1: '',
    expiration2: '',
    expiration3: '',
    to: '',
    isRefrigerated: false,
    enIndications: '',
    arIndications: '',
    hiIndications: '',
    urIndications: '',
    mlIndications: '',
    bnIndications: '',
    tlIndications: ''
  });

  // Check for draft on mount
  useEffect(() => {
    const savedDraft = storage.getItem(DRAFT_STORAGE_KEY);
    if (savedDraft) {
      setHasDraft(true);
    }
  }, []);

  // Auto-save logic
  useEffect(() => {
    if (isAdding || editingId) {
      const draft = {
        form,
        isAdding,
        editingId,
        locationId: selectedLocation,
        timestamp: Date.now()
      };
      storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    }
  }, [form, isAdding, editingId, selectedLocation]);

  const restoreDraft = () => {
    const savedDraft = storage.getItem(DRAFT_STORAGE_KEY);
    if (savedDraft) {
      const { form: draftForm, isAdding: draftAdding, editingId: draftEditingId, locationId: draftLocationId } = JSON.parse(savedDraft);
      setSelectedLocation(draftLocationId);
      setForm(draftForm);
      setIsAdding(draftAdding);
      setEditingId(draftEditingId);
      setHasDraft(false);
    }
  };

  const clearDraft = () => {
    storage.removeItem(DRAFT_STORAGE_KEY);
    setHasDraft(false);
  };

  useEffect(() => {
    setShowSyncPulse(true);
    const timer = setTimeout(() => setShowSyncPulse(false), 2000);
    return () => clearTimeout(timer);
  }, [lastSynced]);

  useEffect(() => {
    if (fetchError) {
      setError(`Fetch Error: ${fetchError}`);
    }
  }, [fetchError]);

  useEffect(() => {
    if (allMedications && allMedications.length > 0 && !hasInitializedExpirationReport.current) {
      hasInitializedExpirationReport.current = true;
      handleRefreshExpirationReport();
    }
  }, [allMedications]);

  const isFirebaseConnected = !!db;

  // Expiration helper
  const parseExpDate = (dateStr: string) => {
    if (!dateStr || dateStr === '-' || dateStr === '.') return null;
    try {
      const parts = dateStr.trim().split(/[-/.]/);
      if (parts.length === 3) {
        let d = parseInt(parts[0]);
        let m = parseInt(parts[1]);
        let y = parseInt(parts[2]);
        
        // If the first part is 4 digits, or the first part is > 31 (cannot be a day),
        // it is in YYYY-MM-DD format!
        if (parts[0].length === 4 || d > 31) {
          y = parseInt(parts[0]);
          m = parseInt(parts[1]);
          d = parseInt(parts[2]);
        }
        
        const fullYear = y < 100 ? 2000 + y : y;
        const date = new Date(fullYear, m - 1, d);
        if (!isNaN(date.getTime())) return date;
      } else if (parts.length === 2) {
        // Could be MM-YYYY or YYYY-MM
        let m = parseInt(parts[0]);
        let y = parseInt(parts[1]);
        if (parts[0].length === 4 || m > 12) {
          y = parseInt(parts[0]);
          m = parseInt(parts[1]);
        }
        const fullYear = y < 100 ? 2000 + y : y;
        const date = new Date(fullYear, m - 1, 1);
        if (!isNaN(date.getTime())) return date;
      }
      
      const d = new Date(dateStr);
      if (!isNaN(d.getTime())) return d;
    } catch { }
    return null;
  };

  const calculateOrder = (med: Medication, target: number = 1) => {
    const qoh = med.qoh || 0;
    const max = med.maxQty || 0;
    const min = med.minQty || 0;
    const targetMax = max * target;
    
    if (targetMax === 0 || min === 0) return 0;
    
    if (targetMax <= qoh || (targetMax - qoh) < min) {
      return 0;
    }
    
    return Math.floor((targetMax - qoh) / min) * min;
  };

  const getSourcingLocationsText = (itemCode: string, orderVal: number, mode: 'qoh' | 'current_exp' | 'next_exp' | 'after_next_exp' = 'qoh') => {
    const list = medicationsByItemCode.get(itemCode) || [];
    const matches = list.filter(om => om.locationId !== selectedLocation);
    
    if (mode === 'qoh') {
      const eligible = matches.filter(om => om.qoh > 0.5 * orderVal);
      if (eligible.length === 0) return 'None';
      return eligible.map(om => {
        const locName = om.locationId === PharmacyLocation.ADULT ? 'Adult' : om.locationId === PharmacyLocation.PEDIATRIC ? 'Pediatric' : 'Mesaieed';
        return `${locName} (${om.qoh} Box)`;
      }).join(' | ');
    } else {
      const now = new Date();
      let start: Date;
      let end: Date;

      if (mode === 'current_exp') {
        start = new Date(now.getFullYear(), now.getMonth(), 1);
        end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      } else if (mode === 'next_exp') {
        start = new Date(now.getFullYear(), now.getMonth() + 1, 1);
        end = new Date(now.getFullYear(), now.getMonth() + 2, 0, 23, 59, 59);
      } else {
        start = new Date(now.getFullYear(), now.getMonth() + 2, 1);
        end = new Date(now.getFullYear(), now.getMonth() + 3, 0, 23, 59, 59);
      }

      const eligible = matches.filter(om => {
        if (om.qoh <= 0) return false;
        const omExpDate = om.expiration1 ? parseExpDate(om.expiration1) : null;
        if (omExpDate && omExpDate >= start && omExpDate <= end) return false;
        return true;
      });

      if (eligible.length === 0) return 'None';
      return eligible.map(om => {
        const locName = om.locationId === PharmacyLocation.ADULT ? 'Adult' : om.locationId === PharmacyLocation.PEDIATRIC ? 'Pediatric' : 'Mesaieed';
        return `${locName} (${om.qoh} Box with Better Expiry: ${om.expiration1 || 'No Exp'})`;
      }).join(' | ');
    }
  };

  const getExpirationColor = (dateStr: string) => {
    const date = parseExpDate(dateStr);
    if (!date) return '';
    
    const today = new Date();
    const currentM = startOfMonth(today);
    const nextM = startOfMonth(addMonths(today, 1));
    const afterNextM = startOfMonth(addMonths(today, 2));
    const monthAfterNextNextM = startOfMonth(addMonths(today, 3));
    
    const itemM = startOfMonth(date);
    
    if (isSameMonth(itemM, currentM)) return 'bg-red-500 text-white';
    if (isSameMonth(itemM, nextM)) return 'bg-yellow-400 text-black';
    if (isSameMonth(itemM, afterNextM)) return 'bg-blue-500 text-white';
    if (isSameMonth(itemM, monthAfterNextNextM)) return 'bg-green-500 text-white';
    
    return '';
  };

  const getExpirationPDFColor = (dateStr: string): [number, number, number] | null => {
    if (!dateStr || dateStr === '-' || dateStr === '.') return null;
    const parts = dateStr.split(/[\n,]/).map(p => p.trim()).filter(Boolean);
    let bestColor: [number, number, number] | null = null;
    let highestPriority = 0; // 0 = none, 1 = green, 2 = blue, 3 = yellow, 4 = red
    
    for (const part of parts) {
      const date = parseExpDate(part);
      if (!date) continue;
      const today = new Date();
      const currentM = startOfMonth(today);
      const nextM = startOfMonth(addMonths(today, 1));
      const afterNextM = startOfMonth(addMonths(today, 2));
      const monthAfterNextNextM = startOfMonth(addMonths(today, 3));
      
      const itemM = startOfMonth(date);
      
      if (isSameMonth(itemM, currentM)) {
        if (highestPriority < 4) {
          highestPriority = 4;
          bestColor = [239, 68, 68];
        }
      } else if (isSameMonth(itemM, nextM)) {
        if (highestPriority < 3) {
          highestPriority = 3;
          bestColor = [250, 204, 21];
        }
      } else if (isSameMonth(itemM, afterNextM)) {
        if (highestPriority < 2) {
          highestPriority = 2;
          bestColor = [59, 130, 246];
        }
      } else if (isSameMonth(itemM, monthAfterNextNextM)) {
        if (highestPriority < 1) {
          highestPriority = 1;
          bestColor = [34, 197, 94];
        }
      }
    }
    return bestColor;
  };

  const expiringItems = useMemo(() => {
    const today = startOfToday();
    let result = medications.map(med => {
      const dates = [med.expiration1, med.expiration2, med.expiration3]
        .map(parseExpDate)
        .filter(d => d !== null) as Date[];
      
      if (dates.length === 0) return null;
      
      const nextExp = new Date(Math.min(...dates.map(d => d.getTime())));
      const daysLeft = differenceInDays(nextExp, today);
      
      if (daysLeft <= alertThreshold) {
        return { ...med, daysLeft, nextExp };
      }
      return null;
    }).filter(Boolean) as (Medication & { daysLeft: number; nextExp: Date })[];

    if (expSearchMonth) {
      const [year, month] = expSearchMonth.split('-').map(Number);
      result = result.filter(item => {
        return item.nextExp.getFullYear() === year && (item.nextExp.getMonth() + 1) === month;
      });
    }

    if (expSearchQuery) {
      const query = expSearchQuery.toLowerCase();
      result = result.filter(item => {
        const formattedDate = format(item.nextExp, 'dd-MMM-yyyy').toLowerCase();
        const itemName = item.itemName.toLowerCase();
        const itemCode = item.itemCode.toLowerCase();
        return formattedDate.includes(query) || itemName.includes(query) || itemCode.includes(query);
      });
    }

    return result.sort((a, b) => (a.daysLeft || 0) - (b.daysLeft || 0));
  }, [medications, alertThreshold, expSearchQuery, expSearchMonth]);

  const expirationStats = useMemo(() => {
    const today = new Date();
    const currentM = startOfMonth(today);
    const nextM = startOfMonth(addMonths(today, 1));
    const thirdM = startOfMonth(addMonths(today, 2));

    let current = 0;
    let next = 0;
    let third = 0;

    medications.forEach(med => {
      const d1 = parseExpDate(med.expiration1);
      if (d1) {
        const m = startOfMonth(d1);
        if (isSameMonth(m, currentM)) current++;
        else if (isSameMonth(m, nextM)) next++;
        else if (isSameMonth(m, thirdM)) third++;
      }
    });

    return { current, next, third };
  }, [medications]);

  const expiredItemsOverall = useMemo(() => {
    const today = startOfToday();
    const expired = allMedications.filter(med => {
      if (med.qoh <= 0) return false;
      const dates = [med.expiration1, med.expiration2, med.expiration3]
        .map(parseExpDate)
        .filter(d => d !== null) as Date[];
      
      return dates.some(d => isBefore(d, today));
    });

    const grouped: Record<PharmacyLocation, Medication[]> = {
      [PharmacyLocation.ADULT]: [],
      [PharmacyLocation.PEDIATRIC]: [],
      [PharmacyLocation.MESAIEED]: [],
    };

    expired.forEach(med => {
      if (grouped[med.locationId]) {
        grouped[med.locationId].push(med);
      }
    });

    return grouped;
  }, [allMedications]);

  const toggleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const sortedMedications = useMemo(() => {
    let result = [...medications];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(m => 
        (m.itemName && m.itemName.toLowerCase().includes(q)) || 
        (m.itemCode && m.itemCode.toLowerCase().includes(q)) ||
        (m.generic && m.generic.toLowerCase().includes(q)) ||
        (m.to && m.to.toLowerCase().includes(q)) ||
        (q === 'refrig' && m.isRefrigerated) ||
        (q === 'refridge' && m.isRefrigerated) ||
        (q === 'refrigerated' && m.isRefrigerated)
      );
    }

    // Stock Status (Single-select, "all" default)
    if (stockFilter !== 'all') {
      result = result.filter(m => {
        const isOut = m.qoh <= 0;
        const isLow = !isOut && m.maxQty > 0 && m.qoh < m.maxQty * 0.3;
        const isIn = !isOut && !isLow;
        
        if (stockFilter === 'in') return isIn;
        if (stockFilter === 'low') return isLow;
        if (stockFilter === 'out') return isOut;
        return true;
      });
    }

    // Classification (Single-select or unselect)
    if (classificationFilter) {
      result = result.filter(m => {
        const isQatari = !!(m.qatari && (m.qatari.trim().toUpperCase() === 'TRUE' || m.qatari.trim().toUpperCase() === 'QATARI'));
        const isRestricted = !!(m.restriction && m.restriction.trim() !== '');
        
        if (classificationFilter === 'qatari') return isQatari;
        if (classificationFilter === 'restricted') return isRestricted;
        return true;
      });
    }

    // Type (Single-select or unselect)
    if (typeFilter) {
      result = result.filter(m => {
        const isGeneric = !!(m.generic && m.generic.toLowerCase().includes('generic'));
        const isBrand = !!(m.generic && m.generic.toLowerCase().includes('brand'));
        
        if (typeFilter === 'generic') return isGeneric;
        if (typeFilter === 'brand') return isBrand;
        return true;
      });
    }

    // Refrigerated filter (Ref selection or unselect)
    if (refFilter) {
      result = result.filter(m => !!m.isRefrigerated);
    }

    // EXP RANGE
    if (expStart || expEnd) {
      const start = expStart ? new Date(expStart) : null;
      const end = expEnd ? new Date(expEnd) : null;

      result = result.filter(m => {
        const dates = [m.expiration1, m.expiration2, m.expiration3]
          .map(parseExpDate)
          .filter(d => d !== null) as Date[];

        if (dates.length === 0) return !expStart && !expEnd;

        return dates.some(d => {
          let matches = true;
          if (start && d < start) matches = false;
          if (end && d > end) matches = false;
          return matches;
        });
      });
    }

    if (showSourcingTransferOnly) {
      if (sourcingReportType === 'qoh') {
        result = result.filter(m => {
          const isOut = m.qoh <= 0;
          const isLow = !isOut && m.maxQty > 0 && m.qoh < m.maxQty * 0.3;
          if (!isOut && !isLow) return false;

          const oQty = calculateOrder(m, 1);
          if (oQty <= 0) return false;

          // Check if other locations have qoh > 50% of this orderQty
          const list = m.itemCode ? (medicationsByItemCode.get(m.itemCode) || []) : [];
          const matches = list.filter(om => om.locationId !== selectedLocation);
          return matches.some(om => om.qoh > 0.5 * oQty);
        });
      } else {
        const now = new Date();
        let start: Date;
        let end: Date;

        if (sourcingReportType === 'current_exp') {
          start = new Date(now.getFullYear(), now.getMonth(), 1);
          end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
        } else if (sourcingReportType === 'next_exp') {
          start = new Date(now.getFullYear(), now.getMonth() + 1, 1);
          end = new Date(now.getFullYear(), now.getMonth() + 2, 0, 23, 59, 59);
        } else {
          start = new Date(now.getFullYear(), now.getMonth() + 2, 1);
          end = new Date(now.getFullYear(), now.getMonth() + 3, 0, 23, 59, 59);
        }

        result = result.filter(m => {
          if (m.qoh <= 0) return false;
          const expDate = m.expiration1 ? parseExpDate(m.expiration1) : null;
          if (!expDate || expDate < start || expDate > end) return false;

          const list = m.itemCode ? (medicationsByItemCode.get(m.itemCode) || []) : [];
          const matches = list.filter(om => om.locationId !== selectedLocation);
          return matches.some(om => {
            if (om.qoh <= 0) return false;
            const omExpDate = om.expiration1 ? parseExpDate(om.expiration1) : null;
            if (omExpDate && omExpDate >= start && omExpDate <= end) return false;
            return true;
          });
        });
      }
    }

    if (showOnlyThresholdAlerts) {
      result = result.filter(m => {
        const isOut = m.qoh <= 0;
        return !isOut && m.maxQty > 0 && (m.qoh / m.maxQty) * 100 < stockAlertThreshold;
      });
    }

    return result.sort((a, b) => {
      const multiplier = sortOrder === 'asc' ? 1 : -1;
      
      if (['qoh', 'minQty', 'maxQty', 'averageCost', 'totalValue'].includes(sortField)) {
        const valA = Number(a[sortField as keyof Medication]) || 0;
        const valB = Number(b[sortField as keyof Medication]) || 0;
        return (valA - valB) * multiplier;
      }
      
      if (sortField.startsWith('expiration')) {
        const dateA = parseExpDate(a[sortField as keyof Medication] as string);
        const dateB = parseExpDate(b[sortField as keyof Medication] as string);
        
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1 * multiplier;
        if (!dateB) return -1 * multiplier;
        
        return (dateA.getTime() - dateB.getTime()) * multiplier;
      }
      
      const valA = String(a[sortField as keyof Medication] || '').toLowerCase();
      const valB = String(b[sortField as keyof Medication] || '').toLowerCase();
      
      if (valA < valB) return -1 * multiplier;
      if (valA > valB) return 1 * multiplier;
      return 0;
    });
  }, [medications, sortField, sortOrder, stockFilter, classificationFilter, typeFilter, refFilter, expStart, expEnd, searchQuery, showSourcingTransferOnly, sourcingReportType, allMedications, selectedLocation, stockAlertThreshold, showOnlyThresholdAlerts]);

  const filterCounts = useMemo(() => {
    const all = medications.length;
    const inStock = medications.filter(m => m.qoh > 0 && !(m.maxQty > 0 && m.qoh < m.maxQty * 0.3)).length;
    const lowStock = medications.filter(m => m.qoh > 0 && m.maxQty > 0 && m.qoh < m.maxQty * 0.3).length;
    const outOfStock = medications.filter(m => m.qoh <= 0).length;
    const qatari = medications.filter(m => m.qatari && (m.qatari.trim().toUpperCase() === 'TRUE' || m.qatari.trim().toUpperCase() === 'QATARI') && m.qoh > 0).length;
    const restricted = medications.filter(m => m.restriction && m.restriction.trim() !== '' && m.qoh > 0).length;
    const generics = medications.filter(m => m.generic && m.generic.toLowerCase().includes('generic') && m.qoh > 0).length;
    const brands = medications.filter(m => m.generic && m.generic.toLowerCase().includes('brand') && m.qoh > 0).length;
    const refrigerated = medications.filter(m => m.isRefrigerated && m.qoh > 0).length;
    const thresholdAlerts = medications.filter(m => m.qoh > 0 && m.maxQty > 0 && (m.qoh / m.maxQty) * 100 < stockAlertThreshold).length;

    return { all, inStock, lowStock, outOfStock, qatari, restricted, generics, brands, refrigerated, thresholdAlerts };
  }, [medications, stockAlertThreshold]);

  const sourcingTransferCount = useMemo(() => {
    return (medications || []).filter(m => {
      const isOut = m.qoh <= 0;
      const isLow = !isOut && m.maxQty > 0 && m.qoh < m.maxQty * 0.3;
      if (!isOut && !isLow) return false;

      const oQty = calculateOrder(m, 1);
      if (oQty <= 0) return false;

      const list = m.itemCode ? (medicationsByItemCode.get(m.itemCode) || []) : [];
      const matches = list.filter(om => om.locationId !== selectedLocation);
      return matches.some(om => om.qoh > 0.5 * oQty);
    }).length;
  }, [medications, medicationsByItemCode, selectedLocation]);

  const currentExpSourcingCount = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    return (medications || []).filter(m => {
      if (m.qoh <= 0) return false;
      const expDate = m.expiration1 ? parseExpDate(m.expiration1) : null;
      if (!expDate || expDate < start || expDate > end) return false;

      const list = m.itemCode ? (medicationsByItemCode.get(m.itemCode) || []) : [];
      const matches = list.filter(om => om.locationId !== selectedLocation);
      return matches.some(om => {
        if (om.qoh <= 0) return false;
        const omExpDate = om.expiration1 ? parseExpDate(om.expiration1) : null;
        if (omExpDate && omExpDate >= start && omExpDate <= end) return false;
        return true;
      });
    }).length;
  }, [medications, medicationsByItemCode, selectedLocation]);

  const nextExpSourcingCount = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 2, 0, 23, 59, 59);

    return (medications || []).filter(m => {
      if (m.qoh <= 0) return false;
      const expDate = m.expiration1 ? parseExpDate(m.expiration1) : null;
      if (!expDate || expDate < start || expDate > end) return false;

      const list = m.itemCode ? (medicationsByItemCode.get(m.itemCode) || []) : [];
      const matches = list.filter(om => om.locationId !== selectedLocation);
      return matches.some(om => {
        if (om.qoh <= 0) return false;
        const omExpDate = om.expiration1 ? parseExpDate(om.expiration1) : null;
        if (omExpDate && omExpDate >= start && omExpDate <= end) return false;
        return true;
      });
    }).length;
  }, [medications, medicationsByItemCode, selectedLocation]);

  const afterNextExpSourcingCount = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() + 2, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 3, 0, 23, 59, 59);

    return (medications || []).filter(m => {
      if (m.qoh <= 0) return false;
      const expDate = m.expiration1 ? parseExpDate(m.expiration1) : null;
      if (!expDate || expDate < start || expDate > end) return false;

      const list = m.itemCode ? (medicationsByItemCode.get(m.itemCode) || []) : [];
      const matches = list.filter(om => om.locationId !== selectedLocation);
      return matches.some(om => {
        if (om.qoh <= 0) return false;
        const omExpDate = om.expiration1 ? parseExpDate(om.expiration1) : null;
        if (omExpDate && omExpDate >= start && omExpDate <= end) return false;
        return true;
      });
    }).length;
  }, [medications, medicationsByItemCode, selectedLocation]);

  const handleExcelUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        setIsImporting(true);
        setBulkImportProgress({ current: 0, total: 100, stage: 'Reading Excel workbook...' });
        setError(null);
        setSuccess(null);
        const dataBuffer = evt.target?.result;
        const wb = XLSX.read(dataBuffer, { type: 'array', cellDates: true });
        const allMedsList: any[] = [];
        const tempReportList: any[] = [];
        let sheetsFound = 0;

        const getRowValue = (row: any, keys: string[]) => {
          const rowKeys = Object.keys(row);
          for (const k of keys) {
            const normalizedK = k.toLowerCase().replace(/[\s\-_.]/g, '');
            const found = rowKeys.find(rk => {
              const normalizedRK = rk.toLowerCase().replace(/[\s\-_.]/g, '');
              
              // Exact match or prefix/suffix match
              if (normalizedRK === normalizedK || normalizedRK.includes(normalizedK) || normalizedK.includes(normalizedRK)) {
                return true;
              }

              // Common variants for Item Code
              if (normalizedK === 'itemcode' && (normalizedRK === 'code' || normalizedRK === 'id' || normalizedRK === 'artno' || normalizedRK === 'material')) return true;
              // Common variants for QOH
              if (normalizedK === 'qoh' && (normalizedRK === 'qty' || normalizedRK === 'quantity' || normalizedRK === 'stock' || normalizedRK === 'count')) return true;

              // Special handling for Exp 1, 2, 3
              const digitMatch = normalizedK.match(/\d/);
              if (digitMatch && (normalizedK.includes('exp') || normalizedK.includes('expiry'))) {
                const digit = digitMatch[0];
                const rkHasDigit = normalizedRK.includes(digit);
                const rkIsExp = normalizedRK.includes('exp') || normalizedRK.includes('expiry') || normalizedRK.includes('date');
                if (rkHasDigit && rkIsExp) return true;
              }
              
              return false;
            });
            if (found !== undefined) return row[found];
          }
          return undefined;
        };

        const getSafeDateComponents = (d: Date): { year: number; month: number; day: number } => {
          const t = d.getTime();
          
          // Local midnight candidates
          const prevLocal = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
          const nextLocal = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0);
          const distPrevLocal = Math.abs(t - prevLocal.getTime());
          const distNextLocal = Math.abs(nextLocal.getTime() - t);
          const closestLocal = distPrevLocal < distNextLocal ? prevLocal : nextLocal;
          const minLocalDist = Math.min(distPrevLocal, distNextLocal);

          // UTC midnight candidates
          const prevUTCVal = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
          const nextUTCVal = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
          const distPrevUTC = Math.abs(t - prevUTCVal);
          const distNextUTC = Math.abs(nextUTCVal - t);
          const closestUTCVal = distPrevUTC < distNextUTC ? prevUTCVal : nextUTCVal;
          const minUTCDist = Math.min(distPrevUTC, distNextUTC);

          if (minUTCDist < minLocalDist) {
            const dUtc = new Date(closestUTCVal);
            return {
              year: dUtc.getUTCFullYear(),
              month: dUtc.getUTCMonth() + 1,
              day: dUtc.getUTCDate()
            };
          } else {
            return {
              year: closestLocal.getFullYear(),
              month: closestLocal.getMonth() + 1,
              day: closestLocal.getDate()
            };
          }
        };

        const formatExp = (val: any) => {
          if (val === undefined || val === null || val === '') return '';
          
          let dateObj: Date | null = null;

          if (val instanceof Date) {
            if (isNaN(val.getTime())) return '';
            const comps = getSafeDateComponents(val);
            dateObj = new Date(comps.year, comps.month - 1, comps.day);
          } else if (typeof val === 'number') {
            // Excel serial date fallback
            try {
              const parsed = XLSX.SSF.parse_date_code(val);
              dateObj = new Date(parsed.y, parsed.m - 1, parsed.d);
            } catch (e) {
              return String(val);
            }
          } else if (typeof val === 'string') {
            const parsedStr = parseExpDate(val);
            if (parsedStr) {
              dateObj = parsedStr;
            } else {
              const d = new Date(val);
              if (!isNaN(d.getTime())) {
                const comps = getSafeDateComponents(d);
                dateObj = new Date(comps.year, comps.month - 1, comps.day);
              }
            }
          }

          if (dateObj && !isNaN(dateObj.getTime())) {
            return format(dateObj, 'dd-MM-yyyy');
          }
          
          return String(val);
        };

        let sheetsTotal = wb.SheetNames.length;
        wb.SheetNames.forEach(wsname => {
          let locationId: PharmacyLocation | null = null;
          const lowerName = wsname.toLowerCase().trim();
          
          // Location keywords with more variants
          if (lowerName.match(/adult|male|main/i)) locationId = PharmacyLocation.ADULT;
          else if (lowerName.match(/pediatric|peds|child|ped/i)) locationId = PharmacyLocation.PEDIATRIC;
          else if (lowerName.match(/mesaieed|mesai|msd|mes/i)) locationId = PharmacyLocation.MESAIEED;

          // Single sheet fallback - if only 1 sheet, use selectedLocation regardless of name
          if (!locationId && sheetsTotal === 1) {
            locationId = selectedLocation;
            console.log(`Single sheet detected, defaulting to location: ${locationId}`);
          }

          if (!locationId) {
            console.warn(`Skipping sheet "${wsname}" - could not identify location.`);
            return;
          }
          sheetsFound++;

          const ws = wb.Sheets[wsname];
          const dataRows = XLSX.utils.sheet_to_json(ws) as any[];

          const sheetMeds = dataRows.map((row) => {
            // Very permissive field mapping
            const itemCode = String(getRowValue(row, ['itemCode', 'Code', 'ItemNo', 'Item No', 'Product Code', 'Reference']) || '');
            const itemName = String(getRowValue(row, ['itemName', 'Name', 'Description', 'ItemName', 'Item Name', 'Product']) || '');
            const generic = String(getRowValue(row, ['generic', 'Generic Name', 'GenericName', 'Generic', 'GenericName']) || '');
            const to = String(getRowValue(row, ['to', 'Linked', 'Cross Reference', 'BrandItem', 'GenericItem']) || '');
            const enIndications = String(getRowValue(row, ['enIndications', 'EN Indications', 'EN_Indications', 'Indications EN', 'Indications (EN)', 'English Indications', 'English', 'Indications English', 'Indications_English']) || '');
            const arIndications = String(getRowValue(row, ['arIndications', 'AR Indications', 'AR_Indications', 'Indications AR', 'Indications (AR)', 'Arabic Indications', 'Arabic', 'Indications Arabic', 'Indications_Arabic']) || '');
            const hiIndications = String(getRowValue(row, ['hiIndications', 'HI Indications', 'HI_Indications', 'Indications HI', 'Indications (HI)', 'Hindi Indications', 'Hindi', 'Indications Hindi', 'Indications_Hindi']) || '');
            const urIndications = String(getRowValue(row, ['urIndications', 'UR Indications', 'UR_Indications', 'Indications UR', 'Indications (UR)', 'Urdu Indications', 'Urdu', 'Indications Urdu', 'Indications_Urdu']) || '');
            const mlIndications = String(getRowValue(row, ['mlIndications', 'ML Indications', 'ML_Indications', 'Indications ML', 'Indications (ML)', 'Malayalam Indications', 'Malayalam', 'Indications Malayalam', 'Indications_Malayalam']) || '');
            const bnIndications = String(getRowValue(row, ['bnIndications', 'BN Indications', 'BN_Indications', 'Indications BN', 'Indications (BN)', 'Bengali Indications', 'Bengali', 'Indications Bengali', 'Indications_Bengali']) || '');
            const tlIndications = String(getRowValue(row, ['tlIndications', 'TL Indications', 'TL_Indications', 'Indications TL', 'Indications (TL)', 'Tagalog Indications', 'Tagalog', 'Indications Tagalog', 'Indications_Tagalog']) || '');
            
            // Strict Refrigerated Detection matching Column M ('Refridge' / 'isRefrigerated' / 'Refrig')
            let isRefrigerated = false;
            
            const refridgeRaw = getRowValue(row, ['Refridge', 'isRefrigerated', 'Refrig']);
            if (refridgeRaw !== undefined && refridgeRaw !== null) {
              if (refridgeRaw === true || refridgeRaw === 1) {
                isRefrigerated = true;
              } else {
                const sVal = String(refridgeRaw).trim().toLowerCase();
                // Positive matches for active refrigeration
                if (
                  sVal === 'yes' || 
                  sVal === 'y' || 
                  sVal === 'true' || 
                  sVal === '1' || 
                  sVal === 'refrig' || 
                  sVal === 'refrigerated' || 
                  sVal === 'ref' || 
                  sVal === 'required' || 
                  sVal.includes('✓') ||
                  sVal.includes('yes') ||
                  sVal.includes('keep') ||
                  sVal.includes('refrig') ||
                  sVal.includes('fridge') ||
                  sVal.includes('2-8') ||
                  sVal.includes('*') ||
                  sVal.includes('required')
                ) {
                  isRefrigerated = true;
                }
              }
            }
            
            if (!itemName) return null;

            const restrictionVal = getRowValue(row, ['restriction', 'restrict', 'restricted', 'restrictions', 'class', 'classification', 'category']);
            const qatariVal = getRowValue(row, ['qatari', 'qatar', 'qat', 'local']);
            const restriction = restrictionVal !== undefined && restrictionVal !== null ? String(restrictionVal).trim() : '';
            const qatari = qatariVal !== undefined && qatariVal !== null ? String(qatariVal).trim() : '';

            const origExp1 = formatExp(getRowValue(row, ['exp1', 'expir1', 'expir_1', 'expiry1', 'primary exp', 'expiration1', 'exp date 1']));
            const origExp2 = formatExp(getRowValue(row, ['exp2', 'expir2', 'expir_2', 'expiry2', 'secondary exp', 'expiration2', 'exp date 2']));
            const origExp3 = formatExp(getRowValue(row, ['exp3', 'expir3', 'expir_3', 'expiry3', 'final exp', 'expiration3', 'exp date 3']));

            const newExp1 = origExp1 || '';
            const newExp2 = origExp2 || '';
            const newExp3 = origExp3 || '';
            const wasRearranged = false;

            const finalItemCode = itemCode || `TEMP-${Math.random().toString(36).substr(2, 5)}`;
            if (locationId && wasRearranged) {
              tempReportList.push({
                itemCode: finalItemCode,
                itemName,
                locationId: locationId!,
                originalExp1: origExp1,
                originalExp2: origExp2,
                originalExp3: origExp3,
                rearrangedExp1: newExp1,
                rearrangedExp2: newExp2,
                rearrangedExp3: newExp3,
                wasRearranged
              });
            }

            return {
              itemCode: finalItemCode,
              itemName,
              generic,
              to,
              isRefrigerated: !!isRefrigerated,
              restriction,
              qatari,
              qoh: Number(getRowValue(row, ['qoh', 'Quantity', 'Qty', 'Stock', 'Inventory', 'Total', 'Available']) || 0),
              consumption: Number(getRowValue(row, ['consumption', 'Consumption', 'Cons', 'Usage', 'Last 5 Months', 'Usage 5 Months', 'Consumption Last 5 Months']) || 0),
              minQty: Number(getRowValue(row, ['minQty', 'Min', 'Order Min', 'Minimum']) || 0),
              maxQty: Number(getRowValue(row, ['maxQty', 'Max', 'Order Max', 'Maximum']) || 0),
              expiration1: newExp1,
              expiration2: newExp2,
              expiration3: newExp3,
              enIndications,
              arIndications,
              hiIndications,
              urIndications,
              mlIndications,
              bnIndications,
              tlIndications,
              locationId: locationId!,
            };
          }).filter(Boolean) as any[];

          allMedsList.push(...sheetMeds);
        });

        if (allMedsList.length === 0) {
          if (sheetsFound === 0) {
            throw new Error(`Could not identify locations from sheet names: ${wb.SheetNames.join(', ')}. Please rename sheets to 'Adult', 'Pediatric', or 'Mesaieed'.`);
          }
          throw new Error("No valid medication data found in the matched sheets.");
        }

        await medicationOps.bulkAdd(allMedsList, { photoStrategy: importPhotoStrategy }, (p) => {
          setBulkImportProgress(p);
        });
        await refresh();
        
        // Fetch up-to-date medications to correctly check for missing translations
        let latestMeds: Medication[] = [];
        try {
          const cloudAvailable = await ensureCloudAvailabilityChecked();
          if (!cloudAvailable || !db || isLocalFallbackActive()) {
            latestMeds = await sharedDb.getMedications();
          } else {
            const snap = await getDocs(query(collection(db, 'medications')));
            latestMeds = snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) as any[];
          }
        } catch (err) {
          if (isFallbackFirestoreError(err)) {
            activateLocalFallback('admin_import_check_fallback', isQuotaExceededError(err));
          }
          console.warn('Failed to fetch latest medications for translation count, trying local server:', err);
          latestMeds = await sharedDb.getMedications().catch(() => []);
        }

        // Check untranslated count amongst the locations that were imported
        const uploadedLocs = new Set(allMedsList.map(m => m.locationId));
        const filteredLatest = latestMeds.filter(m => uploadedLocs.has(m.locationId));

        const untranslatedCount = filteredLatest.filter(m => 
          ((m.enIndications && m.enIndications.trim() !== '') || (m.arIndications && m.arIndications.trim() !== '')) && 
          (!m.hiIndications || m.hiIndications.trim() === '')
        ).length;

        setRearrangedReportItems(tempReportList);
        try {
          storage.setItem('rearranged_report_last_upload', JSON.stringify(tempReportList));
        } catch (e) {
          console.warn('Failed to save rearrangement report to localStorage:', e);
        }

        const rearrangedCount = tempReportList.filter(item => item.wasRearranged).length;
        const successMsgPrefix = rearrangedCount > 0 
          ? `Rearranged expiry dates for ${rearrangedCount} items. `
          : '';

        if (untranslatedCount > 0) {
          setSuccess(`${successMsgPrefix}Imported ${allMedsList.length} items. ${untranslatedCount} items need translation. Click 'AI Translate Missing' to process them.`);
        } else {
          setSuccess(`Success: ${successMsgPrefix}Imported/Updated ${allMedsList.length} items to ${sheetsFound} locations.`);
        }
        setIsBulkMode(false);
      } catch (error: any) {
        setError(error.message);
      } finally {
        setIsImporting(false);
        setBulkImportProgress(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleBulkPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsBulkPhotoUploading(true);
      setError(null);
      setSuccess(null);
      setBulkPhotoProgress({ current: 0, total: 0 });

      const zip = new JSZip();
      const content = await zip.loadAsync(file);
      
      const imageFiles = Object.keys(content.files).filter(fileName => {
        const lower = fileName.toLowerCase();
        return !content.files[fileName].dir && (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp'));
      });

      if (imageFiles.length === 0) {
        throw new Error("No valid image files found in the ZIP archive.");
      }

      setBulkPhotoProgress({ current: 0, total: imageFiles.length });
      setSkippedUploads([]);
      
      let updatedCount = 0;
      let skipped: string[] = [];

      // If we don't have Firebase, fetch ALL medications once to matching against all locations
      let allMeds: Medication[] = medications;
      if (!db) {
        try {
          allMeds = await sharedDb.getMedications();
        } catch (e) {
          console.warn("Could not fetch all meds for bulk matching, using current location list only.");
        }
      }

      // Process in small batches to avoid blocking UI too much
      for (let i = 0; i < imageFiles.length; i++) {
        const fileName = imageFiles[i];
        
        // Parse location from folder name if present
        // Expected structure: "Adult/itemcode.jpg" or just "itemcode.jpg"
        const pathParts = fileName.split('/');
        let targetLocationId: PharmacyLocation | null = null;
        let itemCode = '';

        if (pathParts.length >= 2) {
          const folderName = pathParts[pathParts.length - 2].toLowerCase();
          itemCode = pathParts[pathParts.length - 1].replace(/\.[^/.]+$/, "").trim();
          
          if (folderName.includes('adult') || folderName.includes('male') || folderName.includes('main')) targetLocationId = PharmacyLocation.ADULT;
          else if (folderName.includes('pediatric') || folderName.includes('peds') || folderName.includes('child')) targetLocationId = PharmacyLocation.PEDIATRIC;
          else if (folderName.includes('mesaieed') || folderName.includes('msd') || folderName.includes('mes')) targetLocationId = PharmacyLocation.MESAIEED;
        } else {
          itemCode = pathParts[0].replace(/\.[^/.]+$/, "").trim();
        }
        
        if (!itemCode) continue;

        // MATCHING LOGIC
        let matchingMeds: Medication[] = [];

        if (targetLocationId) {
          // 1. If folder specified, strictly match that location first
          matchingMeds = allMeds.filter(m => 
            m.itemCode.trim().toLowerCase() === itemCode.toLowerCase() && 
            m.locationId === targetLocationId
          );
        } else {
          // 2. If no folder, match in ALL locations (global photo)
          matchingMeds = allMeds.filter(m => 
            m.itemCode.trim().toLowerCase() === itemCode.toLowerCase()
          );
        }
        
        // 3. Fallback search (only if not found yet and targetLocation was specified but item doesn't exist there, maybe it's miscategorized in zip?)
        // Actually, the user's intent is likely strict if they have folders.
        
        if (matchingMeds.length > 0) {
          const fileData = await content.files[fileName].async('blob');
          
          // Resize image helper
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = (event) => {
              const img = new Image();
              img.onload = () => {
                const canvas = document.createElement('canvas');
                const MAX_WIDTH = 400;
                const scaleSize = MAX_WIDTH / img.width;
                canvas.width = MAX_WIDTH;
                canvas.height = img.height * scaleSize;
                const ctx = canvas.getContext('2d');
                ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/jpeg', 0.7));
              };
              img.src = event.target?.result as string;
            };
            reader.readAsDataURL(fileData);
          });

          // Update all matching medications
          for (const med of matchingMeds) {
            await medicationOps.update(med.id, { imageUrl: dataUrl });
          }
          updatedCount++;
        } else {
          skipped.push(itemCode);
        }
        
        setBulkPhotoProgress(prev => prev ? { ...prev, current: i + 1 } : null);
      }

      setSkippedUploads(skipped);
      await refresh();
      if (skipped.length > 0) {
        setSuccess(`Bulk update complete: ${updatedCount} items updated. ${skipped.length} items skipped (could not find matching item code in any location).`);
      } else {
        setSuccess(`Bulk update complete: ${updatedCount} items successfully updated across all locations.`);
      }
    } catch (err: any) {
      setError(`Bulk photo upload failed: ${err.message}`);
      console.error(err);
    } finally {
      setIsBulkPhotoUploading(false);
      setBulkPhotoProgress(null);
      if (bulkPhotoInputRef.current) bulkPhotoInputRef.current.value = '';
    }
  };

  const handleSave = async (id?: string) => {
    if (!form.itemCode || !form.itemName) return;
    
    // Check for duplicate item code within the same location
    const formattedCode = form.itemCode.trim().toLowerCase();
    const isDuplicate = medications.some(m => 
      m.itemCode.trim().toLowerCase() === formattedCode && 
      m.id !== editingId
    );

    if (isDuplicate) {
      setError(`Duplicate Item Code: "${form.itemCode}" already exists in this location.`);
      return;
    }
    
    try {
      setError(null);
      
      // Auto-translate if only EN provided
      const dataToSave = { ...form };
      if (dataToSave.enIndications && !dataToSave.hiIndications) {
        try {
          const trans = await translateIndications(dataToSave.enIndications!, ['hi', 'ur', 'ml', 'bn', 'tl']);
          dataToSave.hiIndications = trans?.hi || '';
          dataToSave.urIndications = trans?.ur || '';
          dataToSave.mlIndications = trans?.ml || '';
          dataToSave.bnIndications = trans?.bn || '';
          dataToSave.tlIndications = trans?.tl || '';
        } catch (e) {
          console.warn("Manual translation failed", e);
        }
      }

      if (editingId) {
        await medicationOps.update(editingId, dataToSave);
      } else {
        await medicationOps.add({
          ...dataToSave,
          locationId: selectedLocation,
        } as any);
      }
      
      await refresh();
      setEditingId(null);
      setIsAdding(false);
      setForm({ 
        itemCode: '', itemName: '', generic: '', to: '', qoh: 0, minQty: 0, maxQty: 0, 
        expiration1: '', expiration2: '', expiration3: '', imageUrl: '', isRefrigerated: false,
        enIndications: '', arIndications: '', hiIndications: '', urIndications: '', mlIndications: '', bnIndications: '', tlIndications: ''
      });
      clearDraft();
    } catch (error: any) {
      setError(error.message);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm('Are you sure you want to delete this item?')) {
      try {
        setError(null);
        await medicationOps.delete(id);
        await refresh();
      } catch (err: any) {
        setError(err.message || 'Failed to delete medication. Please try again.');
        console.error(err);
      }
    }
  };

  const startEdit = (med: Medication) => {
    setEditingId(med.id);
    setForm({
      itemCode: med.itemCode,
      itemName: med.itemName,
      generic: med.generic || '',
      to: med.to || '',
      qoh: med.qoh,
      minQty: med.minQty ?? 0,
      maxQty: med.maxQty ?? 0,
      expiration1: med.expiration1,
      expiration2: med.expiration2,
      expiration3: med.expiration3,
      imageUrl: med.imageUrl || '',
      isRefrigerated: med.isRefrigerated || false,
      enIndications: med.enIndications || '',
      arIndications: med.arIndications || '',
      hiIndications: med.hiIndications || '',
      urIndications: med.urIndications || '',
      mlIndications: med.mlIndications || '',
      bnIndications: med.bnIndications || '',
      tlIndications: med.tlIndications || ''
    });
  };

  const handleSystemReset = async () => {
    setIsResetting(true);
    setResetError('');

    try {
      // Verify password via backend API
      const verifyRes = await fetch('/api/auth/verify-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: resetPassword.trim() })
      });

      if (!verifyRes.ok) {
        setResetError('Incorrect password. Reset aborted.');
        setIsResetting(false);
        return;
      }

      if (auth && !auth.currentUser) {
        try {
          await signInAnonymously(auth);
        } catch (err) {
          console.warn('Anonymous sign-in failed during reset, proceeding as guest:', err);
          // We don't return here anymore, we'll let Firestore decide if permissions are sufficient
        }
      }

      await systemOps.resetAll();
      await refresh();
      setSuccess('Application has been successfully reset.');
      setIsResetModalOpen(false);
      setResetPassword('');
    } catch (err: any) {
      setResetError(err.message || 'Reset failed.');
    } finally {
      setIsResetting(false);
    }
  };

  const startCorrection = (med: Medication) => {
    setSelectedMedForEdit(med);
    setEditMin(String(med.minQty || 0));
    setEditMax(String(med.maxQty || 0));
    setShowCorrectionModal(true);
  };

  const saveCorrection = async () => {
    if (!selectedMedForEdit) return;
    setIsUpdating(true);
    try {
      await medicationOps.update(selectedMedForEdit.id, {
        minQty: Number(editMin),
        maxQty: Number(editMax)
      });
      setShowCorrectionModal(false);
      setSelectedMedForEdit(null);
      await refresh();
    } catch (err) {
      console.error(err);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleManualTranslate = async () => {
    if (isTranslating) return;
    
    // Refresh lists
    try {
      await refreshAll(true);
      await refresh(true);
    } catch (e) {
      console.warn("Failed to pre-refresh for translation:", e);
    }

    let targetMeds: Medication[] = [];
    try {
      const cloudAvailable = await ensureCloudAvailabilityChecked();
      if (cloudAvailable && db && !isLocalFallbackActive()) {
        const snapshot = await getDocs(collection(db, 'medications'));
        const cloudMeds: Medication[] = [];
        snapshot.forEach(docSnap => {
          cloudMeds.push({ id: docSnap.id, ...docSnap.data() } as Medication);
        });
        targetMeds = cloudMeds;
      } else {
        targetMeds = await sharedDb.getMedications();
      }
    } catch (e) {
      if (isFallbackFirestoreError(e)) {
        activateLocalFallback('admin_translate_fetch_fallback', isQuotaExceededError(e));
      }
      console.warn("Failed to fetch medications directly for translation, using local fallback:", e);
      try {
        targetMeds = await sharedDb.getMedications();
      } catch {
        targetMeds = allMedications || [];
      }
    }
    
    // Filter items that need translation (have English or Arabic text but missing any of the target language translations)
    const medsToTranslate = targetMeds.filter(m => {
      const hasSource = (m.enIndications && m.enIndications.trim() !== '') || (m.arIndications && m.arIndications.trim() !== '');
      const missingTranslation = 
        !m.hiIndications || m.hiIndications.trim() === '' ||
        !m.urIndications || m.urIndications.trim() === '' ||
        !m.mlIndications || m.mlIndications.trim() === '' ||
        !m.bnIndications || m.bnIndications.trim() === '' ||
        !m.tlIndications || m.tlIndications.trim() === '';
      return hasSource && missingTranslation;
    });

    if (medsToTranslate.length === 0) {
      setSuccess("No items across all pharmacy locations need translation. All items are fully translated in all target languages (Hindi, Urdu, Malayalam, Bengali, Tagalog).");
      return;
    }

    try {
      setIsTranslating(true);
      setError(null);
      
      setSuccess("Checking storage for existing translations...");
      const rawTexts = medsToTranslate.map(m => 
        (m.enIndications && m.enIndications.trim() !== '') ? m.enIndications.trim() : m.arIndications?.trim() || ''
      ).filter(text => text !== '') as string[];
      
      const uniqueTexts = Array.from(new Set(rawTexts));

      // Retrieve cached translations in one efficient batch query
      const cachedMap = await translationCacheOps.getTranslations(uniqueTexts);

      const cacheUpdates: { id: string; data: Partial<Medication> }[] = [];
      const remainingMeds: Medication[] = [];

      medsToTranslate.forEach(med => {
        const text = ((med.enIndications && med.enIndications.trim() !== '') ? med.enIndications.trim() : med.arIndications?.trim() || '');
        const cacheHit = cachedMap[text];
        if (cacheHit) {
          cacheUpdates.push({
            id: med.id,
            data: {
              hiIndications: cacheHit.hiIndications || cacheHit.hi || '',
              urIndications: cacheHit.urIndications || cacheHit.ur || '',
              mlIndications: cacheHit.mlIndications || cacheHit.ml || '',
              bnIndications: cacheHit.bnIndications || cacheHit.bn || '',
              tlIndications: cacheHit.tlIndications || cacheHit.tl || ''
            }
          });
        } else {
          remainingMeds.push(med);
        }
      });

      let totalUpdated = 0;

      // Immediately write cached updates to the database (very cheap and fast)
      if (cacheUpdates.length > 0) {
        await medicationOps.bulkUpdate(cacheUpdates);
        totalUpdated += cacheUpdates.length;
        console.log(`Resolved ${cacheUpdates.length} items from translation cache.`);
      }

      if (remainingMeds.length === 0) {
        await refreshAll(true);
        await refresh(true);
        setSuccess(`Completed! All ${totalUpdated} items across all locations resolved from translation cache instantly.`);
        return;
      }

      // If we have remaining newly added items, update only those with Gemini AI
      setSuccess(`Cache hit for ${cacheUpdates.length} items. Translating ${remainingMeds.length} newly added items across all locations with Gemini AI...`);
      setTranslationProgress({ current: 0, total: remainingMeds.length });
      
      const batchSize = 10;
      const allUpdates: { id: string; data: Partial<Medication> }[] = [];
      const allCacheToSave: Record<string, any> = {};
      
      for (let i = 0; i < remainingMeds.length; i += batchSize) {
        const chunk = remainingMeds.slice(i, i + batchSize);
        // Map the text to translate. Prefer English, fallback to Arabic.
        const itemsToTranslate = chunk.map(m => ({ 
          id: m.id, 
          text: (m.enIndications && m.enIndications.trim() !== '') ? m.enIndications : m.arIndications || '' 
        }));
        
        console.log(`Processing translation batch ${Math.floor(i / batchSize) + 1}...`);
        const translationsMap = await batchTranslateIndications(itemsToTranslate, ['hi', 'ur', 'ml', 'bn', 'tl']);
        
        chunk.forEach(med => {
          const trans = translationsMap[med.id];
          if (trans) {
            const dataToSet = {
              hiIndications: trans.hi || '',
              urIndications: trans.ur || '',
              mlIndications: trans.ml || '',
              bnIndications: trans.bn || '',
              tlIndications: trans.tl || ''
            };
            allUpdates.push({
              id: med.id,
              data: dataToSet
            });
            totalUpdated++;

            const text = (med.enIndications && med.enIndications.trim() !== '') ? med.enIndications : med.arIndications || '';
            const cleanText = text.trim();
            if (cleanText) {
              allCacheToSave[cleanText] = dataToSet;
            }
          }
        });
        
        const nextProgress = Math.min(i + batchSize, remainingMeds.length);
        setTranslationProgress({ current: nextProgress, total: remainingMeds.length });
        
        // Wait 3 seconds between batches to be safe with Free Tier limits
        if (i + batchSize < remainingMeds.length) {
          await new Promise(resolve => setTimeout(resolve, 3000));
        }
      }

      if (allUpdates.length > 0) {
        setSuccess(`Saving ${allUpdates.length} translated medications to the database...`);
        await medicationOps.bulkUpdate(allUpdates);
      }

      if (Object.keys(allCacheToSave).length > 0) {
        setSuccess(`Saving ${Object.keys(allCacheToSave).length} translations to the central cache...`);
        await translationCacheOps.saveTranslations(allCacheToSave);
      }
      
      await refreshAll(true);
      await refresh(true);
      setSuccess(`Completed! Successfully updated ${totalUpdated} items across all pharmacy locations (including ${remainingMeds.length} translated via AI).`);
    } catch (err: any) {
      console.error("Translation logic error:", err);
      setError(`Translation failed: ${err.message || 'Unknown error'}. Common causes: API rate limits or quota.`);
    } finally {
      setIsTranslating(false);
      setTranslationProgress(null);
    }
  };

  return (
    <div className="space-y-6 md:space-y-8 pb-20 px-4 md:px-0">
      {skippedUploads.length > 0 && (
        <div className="bg-red-50 border border-red-200 p-4 rounded-2xl animate-in fade-in zoom-in-95">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              Upload Summary
            </h4>
            <button onClick={() => setSkippedUploads([])} className="text-[10px] font-bold text-red-400 hover:text-red-600">Dismiss</button>
          </div>
          <div className="space-y-1 text-[10px] text-red-700/60 leading-tight">
            <p>The following item codes were in the ZIP but didn't match ANY items in the database:</p>
            <div className="flex flex-wrap gap-1.5 pt-1 mb-2">
              {skippedUploads.map((code, idx) => (
                <span key={`${code}-${idx}`} className="px-2 py-0.5 bg-white/50 border border-red-100 rounded text-[9px] font-mono font-medium text-red-600">{code}</span>
              ))}
            </div>
            <div className="bg-amber-50 p-4 rounded-xl border border-amber-200">
               <div className="flex items-center gap-2 text-amber-800 mb-1">
                 <Info size={14} />
                 <p className="font-bold text-[10px] uppercase tracking-wider">Pro Tip: Location-Specific Photos</p>
               </div>
               <p className="text-amber-700/80 text-[10px] leading-relaxed italic">
                 To upload different photos for the same item in different stores, place images in folders named: <br/>
                 <span className="font-bold">"Adult/"</span>, <span className="font-bold">"Pediatric/"</span>, or <span className="font-bold">"Mesaieed/"</span> inside your ZIP. <br/>
                 Files in the root folder will be applied globally to all locations.
               </p>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 md:gap-6">
          <div className="flex flex-col w-full md:w-auto">
            <div className="flex items-center flex-wrap gap-2 mb-4">
              <div className="flex items-center gap-2 px-3 py-1 bg-[#F27D26]/5 rounded-full text-[10px] font-bold text-[#F27D26] uppercase tracking-widest border border-[#F27D26]/10 shadow-sm">
                <UploadCloud className="w-3 h-3" />
                <span className="opacity-60 text-[#141414]">Inventory Updated:</span>
                <span className="text-[#F27D26]">
                  {formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'No Data').toUpperCase()}
                </span>
              </div>
            </div>
            
            <div className="flex items-center justify-between md:justify-start gap-3">
            <h1 className="text-2xl md:text-3xl font-bold text-[#141414]">Management</h1>
            <div className="flex items-center gap-2 px-3 py-1 bg-[#F27D26]/5 rounded-full text-[10px] font-bold text-[#F27D26] uppercase tracking-widest border border-[#F27D26]/10">
              <UploadCloud className="w-3 h-3" />
              <span className="opacity-60 text-[#141414]">Last Update:</span>
              <span className="text-[#F27D26]">
                {formatSafeDate(lastUpdate, 'EEEE, dd-MM-yyyy hh:mm a', 'No Data').toUpperCase()}
              </span>
            </div>
            <button 
              onClick={() => refresh(true)}
              disabled={isSyncing}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all relative ${
                showSyncPulse
                ? 'bg-emerald-50 text-emerald-600 border border-emerald-200 shadow-sm'
                : 'bg-emerald-50/30 text-emerald-600/60 border border-emerald-100'
              } disabled:opacity-50 shadow-sm`}
            >
              <div className={`w-1.5 h-1.5 rounded-full ${showSyncPulse ? 'bg-emerald-500 animate-ping' : 'bg-emerald-400 opacity-50'}`} />
              {isSyncing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Cloud className="w-3 h-3" />
              )}
              {showSyncPulse ? 'Live Update' : `Sync Logged ${format(lastSynced, 'HH:mm')}`}
            </button>
          </div>
          <p className="text-[#141414]/50 text-sm md:text-base">Stock inventory control panel</p>
        </div>
        
        <div className="flex flex-wrap gap-2 w-full md:w-auto">
          <Link 
            to="/admin/expiry-check"
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 bg-orange-50 hover:bg-orange-100 border border-orange-200 text-[#F27D26] rounded-xl text-xs sm:text-sm font-bold transition-colors shadow-sm"
          >
            <UploadCloud className="w-4 h-4" />
            Expiry Check Report
          </Link>
          <Link 
            to="/admin/inventory"
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 bg-[#141414] text-white rounded-xl text-xs sm:text-sm font-bold hover:bg-[#F27D26] transition-colors shadow-lg shadow-black/10"
          >
            <History className="w-4 h-4" />
            Stock Take
          </Link>
          <button 
            onClick={() => setIsBulkMode(true)}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 border border-[#141414]/10 rounded-xl text-xs sm:text-sm font-bold hover:bg-[#141414]/5 transition-colors"
          >
            <ArrowLeftRight className="w-4 h-4" />
            Bulk Import
          </button>
          
          <button 
            onClick={() => setShowOracleQoh(true)}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 bg-gradient-to-r from-teal-500 to-emerald-500 text-white rounded-xl text-xs sm:text-sm font-bold hover:from-teal-600 hover:to-emerald-600 transition-colors shadow-sm"
          >
            <Coins className="w-4 h-4" />
            Oracle QOH
          </button>
          
          <button 
            onClick={() => bulkPhotoInputRef.current?.click()}
            disabled={isBulkPhotoUploading}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 border border-[#141414]/10 rounded-xl text-xs sm:text-sm font-bold hover:bg-[#141414]/5 transition-colors relative"
          >
            {isBulkPhotoUploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            Bulk Photos
            {bulkPhotoProgress && (
              <span className="absolute -top-2 -right-2 bg-[#F27D26] text-white text-[8px] px-1.5 py-0.5 rounded-full shadow-sm font-black">
                {Math.round((bulkPhotoProgress.current / bulkPhotoProgress.total) * 100)}%
              </span>
            )}
          </button>
          <input 
            type="file" 
            ref={bulkPhotoInputRef}
            onChange={handleBulkPhotoUpload}
            className="hidden" 
          />

          <button 
            onClick={() => {
              setForm({ 
                itemCode: '', itemName: '', generic: '', to: '', qoh: 0, minQty: 0, maxQty: 0, 
                expiration1: '', expiration2: '', expiration3: '', imageUrl: '', isRefrigerated: false,
                enIndications: '', arIndications: '', hiIndications: '', urIndications: '', mlIndications: '', bnIndications: '', tlIndications: ''
              });
              setIsAdding(true);
            }}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 bg-[#F27D26] text-white rounded-xl text-xs sm:text-sm font-bold hover:bg-[#F27D26]/90 transition-colors shadow-lg shadow-[#F27D26]/20"
          >
            <Plus className="w-4 h-4" />
            Add New
          </button>

          <button 
            onClick={handleManualTranslate}
            disabled={isTranslating}
            className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-3 md:py-2 bg-emerald-600 text-white rounded-xl text-xs sm:text-sm font-bold hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-200 relative"
          >
            {isTranslating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            AI Translate Missing
            {translationProgress && (
              <span className="absolute -top-2 -right-2 bg-white text-emerald-600 text-[8px] px-1.5 py-0.5 rounded-full shadow-sm font-black border border-emerald-100">
                {Math.round((translationProgress.current / translationProgress.total) * 100)}%
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Danger Zone */}
      <div className="p-6 bg-red-50/30 border border-red-100 rounded-3xl animate-in fade-in slide-in-from-top-4 duration-500">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-red-600">
              <AlertCircle size={18} />
              <h3 className="text-base font-bold uppercase tracking-tight">Danger Zone</h3>
            </div>
            <p className="text-xs text-red-600/60 max-w-xl leading-relaxed">
              Resetting will permanently delete all medications across all locations and clear the entire audit history. This action cannot be undone.
            </p>
          </div>
          <button 
            onClick={() => setIsResetModalOpen(true)}
            className="w-full md:w-auto px-5 py-3 bg-red-600 text-white rounded-xl text-xs font-bold hover:bg-red-700 transition-all shadow-lg shadow-red-200 flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            Reset Application Data
          </button>
        </div>
      </div>

      <AnimatePresence>
        {isTranslating && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="p-5 bg-emerald-50/90 border border-emerald-200 rounded-2xl shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 text-emerald-600 animate-spin shrink-0" />
                <div>
                  <h4 className="font-extrabold text-sm text-emerald-900">AI Medical Translation in Progress</h4>
                  <p className="text-[11px] text-emerald-700/80">Processing missing indications across all pharmacy locations...</p>
                </div>
              </div>
              {translationProgress && translationProgress.total > 0 ? (
                <span className="text-xs sm:text-sm font-black text-emerald-800 font-mono">
                  {Math.round((translationProgress.current / translationProgress.total) * 100)}%
                </span>
              ) : (
                <span className="text-[11px] font-bold text-emerald-600 animate-pulse">Initializing...</span>
              )}
            </div>
            
            <div className="w-full bg-emerald-100/50 h-2 rounded-full overflow-hidden">
              <div 
                className="bg-emerald-600 h-full rounded-full transition-all duration-300 ease-out"
                style={{ 
                  width: `${translationProgress && translationProgress.total > 0 ? (translationProgress.current / translationProgress.total) * 100 : 10}%` 
                }}
              />
            </div>
            {translationProgress && (
              <div className="flex justify-between items-center text-[10px] text-emerald-700/70 font-mono font-bold uppercase tracking-wider">
                <span>Completed: {translationProgress.current} items</span>
                <span>Total items: {translationProgress.total}</span>
              </div>
            )}
          </motion.div>
        )}
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`p-4 border rounded-2xl flex items-start justify-between gap-4 shadow-sm ${
              error.toLowerCase().includes('quota') || error.toLowerCase().includes('limit') || error.toLowerCase().includes('translate') || error.toLowerCase().includes('gemini') || error.toLowerCase().includes('prepay')
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <div className="flex items-start gap-3">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              <div className="space-y-1">
                <p className="text-sm font-bold uppercase tracking-tight">System Message</p>
                <div className="text-xs font-medium leading-relaxed">
                  {(error.toLowerCase().includes('database') || error.toLowerCase().includes('firestore') || error.toLowerCase().includes('reads')) && (error.toLowerCase().includes('quota') || error.toLowerCase().includes('limit')) ? (
                    <div className="space-y-2">
                      <p className="font-black text-red-600">DAILY DATABASE READ LIMIT REACHED</p>
                      <p>Every account has a free limit of 50,000 reads per day. This usually happens after large bulk imports or heavy usage.</p>
                      <p className="p-2 bg-white/50 rounded border border-amber-300">
                        <strong>Solution:</strong> The limit resets automatically <strong>tomorrow</strong> (US time). For now, most features will still work in "Offline Mode" if you've visited the page recently.
                      </p>
                    </div>
                  ) : error.toLowerCase().includes('translate') || error.toLowerCase().includes('gemini') || error.toLowerCase().includes('prepay') || error.toLowerCase().includes('depleted') ? (
                    <div className="space-y-2">
                      <p className="font-black text-amber-900">AI TRANSLATION SERVICE LIMIT / SERVICE UNAVAILABLE</p>
                      <p>{error}</p>
                    </div>
                  ) : (
                    <p>{error}</p>
                  )}
                </div>
              </div>
            </div>
            <button 
              onClick={() => setError(null)}
              className={`p-1 rounded-lg transition-colors ${
                error.toLowerCase().includes('quota') || error.toLowerCase().includes('limit') || error.toLowerCase().includes('translate') || error.toLowerCase().includes('gemini') || error.toLowerCase().includes('prepay')
                ? 'hover:bg-amber-100 text-amber-500'
                : 'hover:bg-red-100 text-red-500'
              }`}
            >
              <XIcon size={16} />
            </button>
          </motion.div>
        )}
        {success && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-4 shadow-sm"
          >
            <div className="flex items-center gap-3 text-emerald-700">
              <Check size={18} />
              <p className="text-sm font-bold">{success}</p>
            </div>
            <button 
              onClick={() => setSuccess(null)}
              className="p-1 hover:bg-emerald-100 rounded-lg transition-colors text-emerald-500"
            >
              <XIcon size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Expiry Reporting - CROSS-LOCATION ALERT */}
      {(Object.entries(expiredItemsOverall) as [unknown, Medication[]][]).some(([locId, list]) => !(isMesaieedHidden && locId === PharmacyLocation.MESAIEED) && list.length > 0) && (
        <div className="p-6 bg-red-50 border border-red-200 rounded-3xl animate-in fade-in slide-in-from-top-6 duration-700">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 bg-red-600 text-white rounded-2xl shadow-lg animate-pulse">
              <AlertTriangle size={20} />
            </div>
            <div>
              <h2 className="text-xl font-black text-red-700 uppercase tracking-tight">Global Expiry Report</h2>
              <p className="text-xs text-red-600/70 font-bold uppercase tracking-widest">
                Urgent review required across both locations
              </p>
            </div>
          </div>
          
          <div className={`grid grid-cols-1 ${isMesaieedHidden ? 'md:grid-cols-2' : 'md:grid-cols-3'} gap-4`}>
            {(Object.entries(expiredItemsOverall) as [PharmacyLocation, Medication[]][])
              .filter(([locId]) => !(isMesaieedHidden && locId === PharmacyLocation.MESAIEED))
              .map(([locId, items]) => {
              const locationName = PHARMACY_NAMES[locId];
              
              return (
                <div key={locId} className="bg-white border border-red-100 rounded-2xl p-4 shadow-sm relative overflow-hidden group">
                  {/* Location Header */}
                  <div className="flex items-center justify-between mb-4 relative z-10">
                    <div className="flex items-center gap-2">
                       <div className={`w-2 h-2 rounded-full ${items.length > 0 ? 'bg-red-500 animate-ping' : 'bg-emerald-500'}`} />
                       <span className="text-[10px] font-black uppercase tracking-tight text-[#141414]/40">{locationName}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${items.length > 0 ? 'bg-red-100 text-red-600' : 'bg-emerald-100 text-emerald-600'}`}>
                      {items.length} EXPIRED
                    </span>
                  </div>

                  {items.length > 0 ? (
                    <div className="space-y-2 max-h-[200px] overflow-y-auto pr-2 scrollbar-hide">
                      {items.map((item, itemIdx) => (
                        <div key={`${item.id}-${itemIdx}`} className="p-3 bg-red-50/50 border border-red-100 rounded-xl hover:bg-red-50 transition-colors">
                          <div className="flex justify-between items-start gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-[11px] font-bold text-[#141414] truncate uppercase">{item.itemName}</p>
                              <p className="text-[9px] font-mono text-[#141414]/40">{item.itemCode}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-[10px] font-black text-red-600">{item.qoh} UNITS</p>
                              <p className="text-[8px] font-bold text-[#141414]/30 uppercase">In Stock</p>
                            </div>
                          </div>
                          <div className="mt-2 pt-2 border-t border-red-100/50 flex items-center justify-between">
                             <div className="flex gap-1.5 overflow-x-auto scrollbar-hide">
                                {[item.expiration1, item.expiration2, item.expiration3].map((exp, idx) => {
                                  const d = parseExpDate(exp);
                                  const isExp = d && isBefore(d, startOfToday());
                                  if (!d || !isExp) return null;
                                  return (
                                    <span key={idx} className="text-[8px] font-black bg-red-600 text-white px-1.5 py-0.5 rounded">
                                      {formatExpirationDate(exp)}
                                    </span>
                                  );
                                })}
                             </div>
                             <button 
                                onClick={() => {
                                  setSelectedLocation(locId as PharmacyLocation);
                                  setSearchQuery(item.itemCode);
                                  // Scroll to inventory section
                                  const invSection = document.getElementById('inventory-section');
                                  if (invSection) {
                                    invSection.scrollIntoView({ behavior: 'smooth' });
                                  }
                                }}
                                className="p-1 hover:bg-red-100 rounded-lg text-red-600 transition-colors"
                              >
                               <ChevronRight size={14} />
                             </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="h-[100px] flex flex-col items-center justify-center text-center opacity-30">
                       <CheckCircle2 size={32} className="text-emerald-500 mb-2" />
                       <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600">All Clear</p>
                    </div>
                  )}
                  
                  {/* Background Decoration */}
                  <div className="absolute -right-4 -bottom-4 opacity-[0.03] rotate-12 group-hover:rotate-6 transition-transform">
                    <AlertTriangle size={80} className="text-red-600" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Expiration Alerts Widget */}
      <div className="flex flex-col gap-6 md:gap-8">
        {/* Top Horizontal Stats Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Inventory Stats Mini Card */}
          <div className="bg-[#141414] text-white p-5 rounded-3xl shadow-xl flex flex-col justify-between border border-white/5">
            <div className="flex justify-between items-start mb-4">
              <div className="p-2 bg-[#F27D26]/20 rounded-xl text-[#F27D26]">
                <Settings2 size={18} />
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">Total Items</p>
                <p className="text-xl font-bold">{formatNumber(medications.length)}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">Expiring Items</p>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-red-400">{formatNumber(expirationStats.current)}</span>
                  <span className="text-[9px] text-white/30 truncate">this month</span>
                </div>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-white/40">Low Stock</p>
                <p className="text-sm font-bold text-amber-400">
                  {formatNumber(medications.filter(m => m.maxQty > 0 && m.qoh < m.maxQty * 0.3).length)}
                </p>
              </div>
            </div>
          </div>

          {/* Activity Feed Card */}
          <div className="bg-white rounded-3xl p-5 border border-[#141414]/10 shadow-sm flex flex-col h-[180px] lg:col-span-2">
             <div className="flex items-center justify-between mb-3">
               <div className="flex items-center gap-2">
                 <History size={16} className="text-[#F27D26]" />
                 <p className="text-[10px] font-black uppercase tracking-widest text-[#141414]/40">Live Activity</p>
               </div>
               <button
                 id="reset-live-activity-btn"
                 disabled={isResettingActivity || audits.length === 0}
                 onClick={() => {
                   if (confirmResetActivity) {
                     handleResetLiveActivity();
                   } else {
                     setConfirmResetActivity(true);
                   }
                 }}
                 className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[9px] font-bold uppercase tracking-widest border transition-all ${
                   isResettingActivity 
                     ? 'bg-gray-50 text-gray-400 border-gray-100 cursor-not-allowed'
                     : audits.length === 0
                     ? 'bg-gray-50/50 text-gray-300 border-gray-100/50 cursor-not-allowed'
                     : confirmResetActivity
                     ? 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100 cursor-pointer animate-pulse'
                     : 'bg-[#141414]/5 text-[#141414]/60 border-[#141414]/10 hover:bg-[#141414]/10 cursor-pointer'
                 }`}
               >
                 {isResettingActivity ? (
                   <>
                     <Loader2 size={10} className="animate-spin" />
                     <span>Resetting...</span>
                   </>
                 ) : confirmResetActivity ? (
                   <>
                     <Trash2 size={10} />
                     <span>Confirm?</span>
                   </>
                 ) : (
                   <>
                     <RotateCcw size={10} />
                     <span>Reset Feed</span>
                   </>
                 )}
               </button>
             </div>
             <div className="flex-1 overflow-y-auto space-y-3 pr-1 scrollbar-hide">
               {auditsLoading ? (
                 <div className="flex justify-center py-4">
                    <Loader2 className="animate-spin w-4 h-4 text-[#F27D26]/40" />
                 </div>
               ) : audits.length > 0 ? (
                 audits.map((audit, idx) => (
                   <div key={`${audit.id || 'audit'}-${idx}`} className="flex flex-col gap-1 border-l-2 border-[#F27D26]/10 pl-2">
                      <p className="text-[10px] font-bold text-[#141414] truncate">{audit.itemName}</p>
                      <div className="flex items-center justify-between text-[8px]">
                        <span className={`font-black uppercase tracking-widest ${audit.variance !== 0 ? 'text-[#F27D26]' : 'text-emerald-600'}`}>
                          {audit.variance > 0 ? `+${audit.variance}` : audit.variance < 0 ? audit.variance : 'MATCH'}
                        </span>
                        <span className="text-[#141414]/30">{audit.auditedAt ? format(audit.auditedAt.toDate ? audit.auditedAt.toDate() : new Date(audit.auditedAt), 'HH:mm') : 'Now'}</span>
                      </div>
                   </div>
                 ))
               ) : (
                 <p className="text-[10px] text-center text-[#141414]/20 italic py-4">No recent edits</p>
               )}
             </div>
          </div>

          {/* System Status Mini Card */}
          <div className="bg-emerald-50 p-5 rounded-3xl border border-emerald-100 flex flex-col justify-between shadow-sm h-[180px] lg:col-span-1">
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 bg-emerald-100 rounded-xl text-emerald-600">
                <RefreshCw size={18} className="animate-spin-slow" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-emerald-800">Cloud Link</h3>
                <p className="text-[9px] text-emerald-600 font-bold uppercase tracking-tight">Real-time Connected</p>
              </div>
            </div>
            
            {/* Quick Location Settings */}
            <div className="border-t border-emerald-200/50 pt-2 flex flex-col gap-1">
              <span className="text-[9px] font-black uppercase tracking-widest text-[#141414]/40">Active Locations Control</span>
              <button
                onClick={() => setMesaieedHidden(!isMesaieedHidden)}
                className={`py-1.5 px-3 rounded-xl text-[10px] font-extrabold uppercase tracking-wider transition-all flex items-center justify-between gap-2 shadow-sm border cursor-pointer ${
                  isMesaieedHidden
                    ? 'bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-200/60'
                    : 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
                }`}
              >
                <span>Mesaieed Store</span>
                <span className="px-1.5 py-0.5 rounded-md text-[8px] bg-white/20">
                  {isMesaieedHidden ? 'HIDDEN' : 'ACTIVE'}
                </span>
              </button>
            </div>

            <div className="flex items-center justify-between text-[9px] text-emerald-700/60 font-bold uppercase pt-1">
              <span>Last Sync</span>
              <span className="text-xs font-bold text-emerald-700">{format(lastSynced, 'HH:mm:ss')}</span>
            </div>
          </div>
        </div>

        {/* Real-Time SSE Sync Diagnostics Panel */}
        <div className="bg-white border border-[#141414]/10 rounded-3xl p-6 shadow-sm flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#141414]/5">
            <div className="flex items-center gap-3">
              <div className={`p-2.5 rounded-2xl ${sseStatus.connected ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                <RefreshCw size={20} className={sseStatus.connected ? "animate-spin" : ""} />
              </div>
              <div>
                <h4 className="text-sm font-bold text-[#141414] uppercase tracking-tight flex flex-wrap items-center gap-2">
                  <span>SSE Real-Time Stream Diagnostics</span>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                    sseStatus.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${sseStatus.connected ? 'bg-emerald-500 animate-ping' : 'bg-rose-500'}`} />
                    {sseStatus.connected ? 'Connected' : 'Disconnected'}
                  </span>
                </h4>
                <p className="text-xs text-[#141414]/50">Monitor real-time synchronization streams between clients and background database environments.</p>
              </div>
            </div>
            
            <button
              onClick={handleSendTestSignal}
              disabled={isSendingTestSignal}
              className="px-4 py-2 bg-[#F27D26] hover:bg-[#d66518] text-white rounded-xl text-xs font-bold hover:shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {isSendingTestSignal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles size={14} />}
              <span>Test Real-Time Broadcast</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-stone-50 border border-stone-100 p-4 rounded-2xl flex flex-col justify-between">
              <span className="text-[9px] font-black uppercase tracking-widest text-[#141414]/40">Last Sync Event</span>
              <div className="mt-2">
                <p className="text-sm font-bold text-[#141414] truncate">
                  {sseStatus.lastEventTimestamp ? format(new Date(sseStatus.lastEventTimestamp), 'dd-MM-yyyy HH:mm:ss') : 'No event received'}
                </p>
                <p className="text-[9px] text-[#141414]/40 font-bold uppercase mt-0.5">
                  {sseStatus.lastEventTimestamp ? 'Timestamp of last message' : 'Awaiting sync payload'}
                </p>
              </div>
            </div>

            <div className="bg-stone-50 border border-stone-100 p-4 rounded-2xl flex flex-col justify-between">
              <span className="text-[9px] font-black uppercase tracking-widest text-[#141414]/40">Last Event Type</span>
              <div className="mt-2">
                <p className="text-sm font-bold text-[#F27D26] uppercase font-mono truncate">
                  {sseStatus.lastEventType || 'N/A'}
                </p>
                <p className="text-[9px] text-[#141414]/40 font-bold uppercase mt-0.5">
                  Broadcast payload identifier
                </p>
              </div>
            </div>

            <div className="bg-stone-50 border border-stone-100 p-4 rounded-2xl flex flex-col justify-between">
              <span className="text-[9px] font-black uppercase tracking-widest text-[#141414]/40">Connection Uptime</span>
              <div className="mt-2">
                <p className="text-sm font-bold text-[#141414]">
                  {sseStatus.connectedAt ? format(new Date(sseStatus.connectedAt), 'HH:mm:ss') : 'N/A'}
                </p>
                <p className="text-[9px] text-[#141414]/40 font-bold uppercase mt-0.5">
                  Established connection time
                </p>
              </div>
            </div>

            <div className="bg-stone-50 border border-stone-100 p-4 rounded-2xl flex flex-col justify-between">
              <span className="text-[9px] font-black uppercase tracking-widest text-[#141414]/40">Reconnect Cycle</span>
              <div className="mt-2">
                <p className={`text-sm font-bold ${sseStatus.reconnectCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {sseStatus.reconnectCount} {sseStatus.reconnectCount === 1 ? 'attempt' : 'attempts'}
                </p>
                <p className="text-[9px] text-[#141414]/40 font-bold uppercase mt-0.5">
                  Stream disconnect count
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="lg:col-span-4 space-y-6">
            {true && (
              <div className="bg-white border border-[#141414]/10 rounded-2xl shadow-sm overflow-hidden mb-6">
                <div className="p-4 bg-stone-50 border-b border-[#141414]/5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-[#F27D26]/10 rounded-xl text-[#F27D26] shrink-0">
                      <ArrowLeftRight size={18} />
                    </div>
                    <div>
                      <h3 className="font-bold text-sm text-[#141414]">Expiration Rearrangement Report</h3>
                      <p className="text-xs text-[#141414]/50 mt-0.5">
                        EXP1 sorted to be nearest expiry, EXP2 next, EXP3 latest. 
                        Total rearranged items: <strong className="text-[#F27D26]">{rearrangedReportItems.length}</strong>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 w-full sm:w-auto">
                    <button
                      onClick={exportToExcel}
                      disabled={rearrangedReportItems.length === 0}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 disabled:hover:bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                    >
                      <FileSpreadsheet size={13} />
                      <span>Excel</span>
                    </button>
                    <button
                      onClick={exportToCSV}
                      disabled={rearrangedReportItems.length === 0}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 disabled:opacity-40 disabled:hover:bg-blue-50 border border-blue-200 text-blue-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                    >
                      <ClipboardPaste size={13} />
                      <span>CSV</span>
                    </button>
                    <button
                      onClick={exportToPDF}
                      disabled={rearrangedReportItems.length === 0}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 disabled:opacity-40 disabled:hover:bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
                    >
                      <ClipboardList size={13} />
                      <span>PDF</span>
                    </button>
                    <button
                      onClick={handleRefreshExpirationReport}
                      disabled={isScanning || isSyncing || isSyncingAll}
                      className="p-2 text-stone-400 hover:text-[#F27D26] hover:bg-[#F27D26]/10 rounded-xl transition-colors cursor-pointer flex items-center gap-1 border border-[#141414]/5 bg-white shadow-sm disabled:opacity-50"
                      title="Scan Active Database for Rearranged Expiries"
                    >
                      <RefreshCw size={14} className={`${isScanning || isSyncing || isSyncingAll ? 'animate-spin' : 'animate-hover-spin'} text-[#F27D26]`} />
                      <span className="text-[10px] font-black uppercase text-[#F27D26] px-1">
                        {isScanning || isSyncing || isSyncingAll ? 'Scanning...' : 'Scan DB'}
                      </span>
                    </button>
                  </div>
                </div>
                
                <div className="p-0 max-h-64 overflow-y-auto custom-scrollbar">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-stone-50 border-b border-[#141414]/5 text-[#141414]/40 text-[9px] font-bold uppercase tracking-wider">
                        <th className="py-2.5 px-4 font-bold">Item Code</th>
                        <th className="py-2.5 px-4 font-bold">Item Name</th>
                        <th className="py-2.5 px-4 font-bold">Location</th>
                        <th className="py-2.5 px-4 text-center font-bold">Original Expiries (1 / 2 / 3)</th>
                        <th className="py-2.5 px-4 text-center font-bold">Rearranged Expiries (1 / 2 / 3)</th>
                        <th className="py-2.5 px-4 text-right font-bold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#141414]/5 text-xs">
                      {rearrangedReportItems.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-12 text-center text-[#141414]/40 font-bold bg-stone-50/50">
                            <div className="flex flex-col items-center justify-center gap-2">
                              <RefreshCw size={24} className={`text-stone-300 mb-1 ${isScanning || isSyncing || isSyncingAll ? 'animate-spin' : 'animate-spin-slow'}`} />
                              <span>{isScanning || isSyncing || isSyncingAll ? 'Scanning active system database fields...' : 'No rearranged expiration items loaded yet.'}</span>
                              <button 
                                onClick={handleRefreshExpirationReport}
                                disabled={isScanning || isSyncing || isSyncingAll}
                                className="mt-2 text-[10px] text-white bg-[#F27D26] hover:bg-[#F27D26]/90 disabled:bg-[#F27D26]/50 px-3 py-1.5 rounded-lg uppercase tracking-wider font-extrabold transition-all shadow-sm cursor-pointer flex items-center gap-1.5"
                              >
                                {(isScanning || isSyncing || isSyncingAll) && <RefreshCw size={12} className="animate-spin" />}
                                <span>{isScanning || isSyncing || isSyncingAll ? 'Scanning Database...' : 'Scan System Inventory Now'}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        rearrangedReportItems.slice(0, 50).map((item, idx) => (
                          <tr key={`${item.itemCode}-${idx}`} className={`hover:bg-stone-50/50 ${item.wasRearranged ? 'bg-[#F27D26]/[0.02]' : ''}`}>
                            <td className="py-2.5 px-4 font-mono font-bold text-[#141414]/60 text-[10px]">{item.itemCode}</td>
                            <td className="py-2.5 px-4 font-medium text-[#141414]/80">{item.itemName}</td>
                            <td className="py-2.5 px-4 font-bold text-[#141414]/50 capitalize">{item.locationId}</td>
                            <td className="py-2.5 px-4 font-mono text-[10px] text-center text-stone-400">
                              {item.originalExp1 || '-'} &nbsp;|&nbsp; {item.originalExp2 || '-'} &nbsp;|&nbsp; {item.originalExp3 || '-'}
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[10px] text-center text-[#141414]/80">
                              <span className={item.originalExp1 !== item.rearrangedExp1 && item.rearrangedExp1 ? 'text-[#F27D26] font-bold' : ''}>{item.rearrangedExp1 || '-'}</span> 
                              &nbsp;|&nbsp; 
                              <span className={item.originalExp2 !== item.rearrangedExp2 && item.rearrangedExp2 ? 'text-[#F27D26] font-bold' : ''}>{item.rearrangedExp2 || '-'}</span> 
                              &nbsp;|&nbsp; 
                              <span className={item.originalExp3 !== item.rearrangedExp3 && item.rearrangedExp3 ? 'text-[#F27D26] font-bold' : ''}>{item.rearrangedExp3 || '-'}</span>
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {item.wasRearranged ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black bg-[#F27D26]/10 text-[#F27D26] uppercase tracking-wider">
                                  Rearranged
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold bg-stone-100 text-stone-400 uppercase tracking-wider">
                                  Unchanged
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  {rearrangedReportItems.length > 50 && (
                    <div className="p-3 text-center bg-stone-50 border-t border-[#141414]/5 text-xs text-[#141414]/40 font-bold">
                      Showing first 50 items of {rearrangedReportItems.length}. Download the report to see all items.
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-[#141414]/10 shadow-sm overflow-hidden">
            <div className="p-4 bg-[#F27D26]/5 border-b border-[#141414]/5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div className="flex items-center justify-between w-full md:w-auto gap-4">
                <div className="flex items-center gap-2">
                  <div className="p-2 bg-[#F27D26]/10 rounded-lg text-[#F27D26]">
                    <AlertTriangle size={18} />
                  </div>
                  <h3 className="font-bold text-sm">Expiration Alerts</h3>
                  <span className="bg-[#F27D26] text-white text-[10px] px-2 py-0.5 rounded-full font-bold">
                    {expiringItems.length}
                  </span>
                </div>
                
                {expiringItems.length > 0 && (
                  <button
                    onClick={() => {
                      const formattedItems = expiringItems.map(item => {
                        if (!item) return '';
                        if (item.qoh <= 0) return '';
                        const formattedDate = format(item.nextExp, 'dd-MMM-yyyy');
                        return `Item code: ${item.itemCode || 'N/A'}\nItem name: ${item.itemName}\nExpires on: ${formattedDate}\nIN: ${item.daysLeft}d\nQTY: ${formatNumber(item.qoh)}`;
                      }).filter(Boolean);
                      
                      if (formattedItems.length === 0) {
                        setError('There are no expiring items with positive quantities (QTY > 0) to share.');
                        return;
                      }
                      
                      const textMessage = formattedItems.join('\n\nNext item\n\n');
                      const locationName = PHARMACY_NAMES[selectedLocation] || selectedLocation;
                      const headerPrefix = `*EXPIRATION ALERTS REPORT*\n*Pharmacy:* ${locationName}\n*Threshold:* ${alertThreshold} days\n\n`;
                      const fullMessage = encodeURIComponent(headerPrefix + textMessage);
                      const whatsappUrl = `https://api.whatsapp.com/send?text=${fullMessage}`;
                      window.open(whatsappUrl, '_blank');
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-[#25D366] hover:bg-[#20BA5A] active:scale-95 text-white text-[10px] font-bold rounded-xl transition-all shadow-sm select-none cursor-pointer"
                    title="Share alerts via WhatsApp"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 448 512" fill="currentColor" className="w-3.5 h-3.5">
                      <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7 .9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/>
                    </svg>
                    <span>Share WhatsApp</span>
                  </button>
                )}
              </div>
              
              <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                <div className="relative flex-1 md:flex-none">
                  <CalendarClock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#141414]/30" />
                  <input 
                    type="month" 
                    value={expSearchMonth}
                    onChange={(e) => setExpSearchMonth(e.target.value)}
                    className="w-full md:w-40 pl-9 pr-2 py-1.5 bg-white border border-[#141414]/10 rounded-lg text-[10px] font-bold focus:outline-none focus:ring-2 focus:ring-[#F27D26]/20 transition-all cursor-pointer"
                  />
                  {expSearchMonth && (
                    <button 
                      onClick={() => setExpSearchMonth('')}
                      className="absolute right-8 top-1/2 -translate-y-1/2 p-0.5 hover:bg-[#141414]/5 rounded text-[#141414]/40"
                    >
                      <XIcon size={12} />
                    </button>
                  )}
                </div>

                <div className="relative flex-1 md:flex-none">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#141414]/30" />
                  <input 
                    type="text" 
                    placeholder="Search name/code..."
                    value={expSearchQuery}
                    onChange={(e) => setExpSearchQuery(e.target.value)}
                    className="w-full md:w-40 pl-9 pr-8 py-1.5 bg-white border border-[#141414]/10 rounded-lg text-[10px] font-bold focus:outline-none focus:ring-2 focus:ring-[#F27D26]/20 transition-all"
                  />
                  {expSearchQuery && (
                    <button 
                      onClick={() => setExpSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 hover:bg-[#141414]/5 rounded text-[#141414]/40"
                    >
                      <XIcon size={12} />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-[10px] font-bold text-[#141414]/40 uppercase tracking-widest hidden sm:inline">Alert Threshold:</span>
                  <div className="flex bg-white border border-[#141414]/10 rounded-lg p-1">
                    {[30, 60, 90].map(val => (
                      <button
                        key={val}
                        onClick={() => setAlertThreshold(val)}
                        className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${
                          alertThreshold === val ? 'bg-[#141414] text-white' : 'text-[#141414]/40 hover:text-[#141414]'
                        }`}
                      >
                        {val}d
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="max-h-[300px] overflow-y-auto">
              {expiringItems.length > 0 ? (
                <div className="divide-y divide-[#141414]/5">
                  {expiringItems.map((item, itemIdx) => {
                    if (!item) return null;
                    const isExpired = item.daysLeft < 0;
                    return (
                      <div 
                        key={`${item.id}-${itemIdx}`} 
                        className={`p-4 flex items-center justify-between hover:bg-[#F27D26]/[0.02] transition-colors ${
                          isExpired ? 'bg-red-50/20 hover:bg-red-50/45 border-l-4 border-red-500' : ''
                        }`}
                      >
                        <div className="flex flex-col">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-xs font-bold ${isExpired ? 'text-red-700' : 'text-[#141414]'}`}>
                              {item.itemName}
                            </span>
                            {isExpired && (
                              <span className="inline-flex items-center gap-1 bg-red-100 text-red-700 text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded animate-pulse">
                                EXPIRED
                              </span>
                            )}
                            {item.isRefrigerated && (
                              <ThermometerSnowflake size={10} className="text-blue-500" />
                            )}
                          </div>
                          <div className="flex flex-col sm:flex-row sm:items-center gap-2 mt-1">
                            <span className="text-[10px] font-mono text-[#141414]/40">{item.itemCode}</span>
                            <div className="flex flex-wrap gap-1">
                              {[item.expiration1, item.expiration2, item.expiration3].map((exp, expIdx) => {
                                if (!exp || exp === '-' || exp === '.') return null;
                                const parsedDate = parseExpDate(exp);
                                const isDateExpired = parsedDate && isBefore(parsedDate, startOfToday());
                                return (
                                  <span 
                                    key={expIdx} 
                                    className={`text-[8.5px] font-bold px-1.5 py-0.5 rounded flex items-center gap-1 ${
                                      isDateExpired 
                                        ? 'bg-red-500 text-white font-black' 
                                        : 'bg-[#141414]/5 text-[#141414]/60'
                                    }`}
                                  >
                                    <span>E{expIdx + 1}: {formatExpirationDate(exp)}</span>
                                    {isDateExpired && <span className="text-[8px]">⚠️</span>}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-6">
                          <div className="text-right">
                            <div className="text-[10px] text-[#141414]/40 font-bold uppercase tracking-widest mb-0.5">Expires On</div>
                            <div className={`text-[10px] font-bold ${isExpired ? 'text-red-700' : 'text-[#141414]'}`}>
                              {format(item.nextExp, 'dd-MMM-yyyy')}
                            </div>
                          </div>
                          <div className="text-right min-w-[90px]">
                            <div className="text-[10px] text-[#141414]/40 font-bold uppercase tracking-widest mb-0.5">
                              {isExpired ? 'Overdue' : 'In'}
                            </div>
                            <div className={`text-sm font-bold ${
                              isExpired 
                                ? 'text-red-650' 
                                : item.daysLeft <= 15 
                                  ? 'text-red-500' 
                                  : item.daysLeft <= 30 
                                    ? 'text-[#F27D26]' 
                                    : 'text-amber-500'
                            }`}>
                              {isExpired ? (
                                <span>{Math.abs(item.daysLeft)}d ago</span>
                              ) : (
                                `${formatNumber(item.daysLeft)}d`
                              )}
                            </div>
                          </div>
                          <div className="text-right min-w-[80px]">
                            <div className="text-[10px] text-[#141414]/40 font-bold uppercase tracking-widest mb-0.5">Qty</div>
                            <div className={`text-sm font-bold ${isExpired && item.qoh > 0 ? 'text-red-700 font-extrabold' : ''}`}>{formatNumber(item.qoh)}</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-10 text-center text-[#141414]/20 font-bold italic text-sm">
                  No medications expiring within {alertThreshold} days.
                </div>
              )}
            </div>
          </div>
        </div>

      </div>
    </div>
    
    <AnimatePresence>
        {isBulkMode && (
          <div className="fixed inset-0 z-[100] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/80 backdrop-blur-md overflow-hidden">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsBulkMode(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="relative w-full max-w-4xl bg-[#141414] text-white p-6 md:p-8 rounded-t-[2.5rem] md:rounded-3xl shadow-2xl space-y-6 max-h-[92vh] md:max-h-[85vh] overflow-y-auto custom-scrollbar"
            >
              <div className="flex justify-between items-center sticky top-0 bg-[#141414] z-10 pb-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 md:p-3 bg-[#F27D26]/20 rounded-2xl text-[#F27D26]">
                    <FileSpreadsheet size={20} className="md:w-6 md:h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg md:text-xl font-bold">Bulk Stock Import</h3>
                    <p className="text-white/40 text-[10px] md:text-sm">Upload Excel workbook to import items</p>
                  </div>
                </div>
                <button 
                  onClick={() => setIsBulkMode(false)}
                  className="p-2 hover:bg-white/10 rounded-xl transition-colors"
                >
                  <XIcon className="w-6 h-6 opacity-50" />
                </button>
              </div>
              
              <div className="max-w-xl mx-auto w-full">
                <div className="space-y-6">
                  <div className="p-4 md:p-6 bg-white/5 rounded-2xl border border-white/10 flex flex-col items-center text-center">
                    {isImporting ? (
                      <div className="w-full py-6 flex flex-col items-center justify-center space-y-6">
                        <div className="relative w-16 h-16 flex items-center justify-center">
                          <span className="absolute inline-flex h-full w-full rounded-full bg-[#F27D26]/20 animate-ping opacity-75"></span>
                          <div className="relative w-12 h-12 bg-[#F27D26]/10 rounded-full flex items-center justify-center border border-[#F27D26]/20">
                            <FileSpreadsheet className="w-6 h-6 text-[#F27D26] animate-pulse" />
                          </div>
                        </div>
                        
                        <div className="space-y-2 w-full text-center">
                          <h4 className="text-sm font-bold text-white tracking-wide uppercase">Importing Excel Data</h4>
                          <p className="text-xs text-white/50 font-medium max-w-sm mx-auto">
                            {bulkImportProgress?.stage || "Processing inventory workbook..."}
                          </p>
                        </div>

                        {bulkImportProgress && (
                          <div className="w-full max-w-md space-y-2">
                            <div className="flex justify-between items-center text-[10px] font-bold tracking-wider text-white/40 uppercase">
                              <span>
                                {bulkImportProgress.total > 100 
                                  ? `${bulkImportProgress.current} / ${bulkImportProgress.total} records`
                                  : `stage progress: ${bulkImportProgress.current}%`
                                }
                              </span>
                              <span className="text-[#F27D26] font-extrabold">
                                {bulkImportProgress.total > 0 
                                  ? Math.round((bulkImportProgress.current / bulkImportProgress.total) * 100) 
                                  : 0}%
                              </span>
                            </div>
                            
                            <div className="w-full bg-white/5 h-2.5 rounded-full overflow-hidden border border-white/5 relative">
                              <motion.div 
                                initial={{ width: 0 }}
                                animate={{ width: `${bulkImportProgress.total > 0 ? Math.round((bulkImportProgress.current / bulkImportProgress.total) * 100) : 0}%` }}
                                transition={{ ease: "easeOut", duration: 0.3 }}
                                className="h-full bg-gradient-to-r from-[#F27D26] to-[#ffaa66] rounded-full"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="w-12 h-12 md:w-16 md:h-16 bg-[#F27D26]/10 rounded-full flex items-center justify-center mb-4">
                          <Upload className="w-6 h-6 md:w-8 md:h-8 text-[#F27D26]" />
                        </div>
                        <p className="text-xs font-bold text-white mb-2 uppercase tracking-widest">Excel File Upload</p>
                        <p className="text-[10px] md:text-xs text-white/40 mb-6 leading-relaxed">
                          Upload an Excel workbook with sheets named <br className="hidden md:block"/>
                          <span className="text-[#F27D26] font-bold">"Adult"</span>, 
                          <span className="text-[#F27D26] font-bold"> "Pediatric"</span>, or 
                          <span className="text-[#F27D26] font-bold"> "Mesaieed"</span>.<br/>
                          Columns: itemCode, itemName, QOH, Min, Max, Exp1, Exp2, Exp3, generic, to (Linked)
                        </p>
                        
                        <div className="w-full space-y-4">
                          <button 
                            onClick={() => { setImportPhotoStrategy('keep'); fileInputRef.current?.click(); }}
                            disabled={isImporting}
                            className="w-full p-4 bg-white text-black hover:bg-white/90 rounded-2xl text-sm font-bold transition-all shadow-xl shadow-white/5 disabled:opacity-50 flex items-center justify-between group"
                          >
                            <div className="flex items-center gap-3">
                              <div className="p-2 bg-[#F27D26]/10 rounded-xl text-[#F27D26]">
                                <Cloud size={18} />
                              </div>
                              <div className="text-left">
                                <p className="font-bold">Keep Photos & Translations</p>
                                <p className="text-[10px] text-black/40 font-medium">Auto-sync photos and AI translations from cloud by item code</p>
                              </div>
                            </div>
                            <ChevronRight size={18} className="opacity-20 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                          </button>

                          <div className="relative">
                            <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-white/5"></span></div>
                            <div className="relative flex justify-center text-[8px] uppercase tracking-widest"><span className="bg-[#141414] px-2 text-white/20 font-black tracking-[0.2em]">or</span></div>
                          </div>

                          <button 
                            onClick={() => { setImportPhotoStrategy('remove'); fileInputRef.current?.click(); }}
                            disabled={isImporting}
                            className="w-full p-4 bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500 hover:text-white rounded-2xl text-sm font-bold transition-all disabled:opacity-50 flex items-center justify-between group"
                          >
                            <div className="flex items-center gap-3">
                              <div className="p-2 bg-red-500/20 rounded-xl">
                                <Trash2 size={18} />
                              </div>
                              <div className="text-left">
                                <p className="font-bold">Remove items photos</p>
                                <p className="text-[10px] opacity-60 font-medium">Wipe all photos for these items</p>
                              </div>
                            </div>
                            <ChevronRight size={18} className="opacity-20 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                          </button>
                        </div>
                      </>
                    )}

                    <input 
                      type="file"
                      ref={fileInputRef}
                      onChange={handleExcelUpload}
                      className="hidden"
                    />
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Location Filter & Table Header */}
      <div id="inventory-section" className="flex flex-col gap-4 px-4 md:px-0 scroll-mt-20">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#F27D26]/10 rounded-xl text-[#F27D26]">
              <ClipboardList size={20} />
            </div>
            <h2 className="text-xl font-bold tracking-tight">Inventory Management</h2>
          </div>
          
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
            <div className="grid grid-cols-1 sm:flex gap-1.5 p-1 bg-[#141414]/5 rounded-2xl w-full md:w-auto">
              {LOCATIONS.filter(loc => !(isMesaieedHidden && loc.id === PharmacyLocation.MESAIEED)).map(loc => (
                <button
                  key={loc.id}
                  onClick={() => setSelectedLocation(loc.id as PharmacyLocation)}
                  className={`flex-1 sm:flex-none whitespace-nowrap px-4 py-3 sm:py-2.5 rounded-xl text-xs font-bold transition-all text-center select-none ${
                    selectedLocation === loc.id 
                      ? loc.id === PharmacyLocation.ADULT
                        ? 'bg-emerald-100 border border-emerald-200 text-emerald-700 shadow-sm'
                        : loc.id === PharmacyLocation.PEDIATRIC
                          ? 'bg-sky-100 border border-sky-200 text-sky-700 shadow-sm'
                          : loc.id === PharmacyLocation.MESAIEED
                            ? 'bg-orange-100 border border-orange-200 text-[#F27D26] shadow-sm'
                            : 'bg-white shadow-sm text-[#141414]'
                      : 'text-[#141414]/50 hover:text-[#141414] hover:bg-white/45'
                  }`}
                >
                  {loc.name.replace('Aw-', '')}
                </button>
              ))}
            </div>

            <button
              onClick={() => handleSourcingToggle('qoh')}
              className={`flex items-center justify-center gap-2 px-4 py-3 sm:py-2.5 rounded-2xl text-xs font-bold transition-all whitespace-nowrap border ${
                showSourcingTransferOnly && sourcingReportType === 'qoh'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-lg ring-2 ring-emerald-600/20'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100 shadow-sm'
              }`}
            >
              <ArrowLeftRight className="w-4 h-4" />
              Sourcing: QOH ({sourcingTransferCount})
            </button>

            <button
              onClick={() => handleSourcingToggle('current_exp')}
              className={`flex items-center justify-center gap-2 px-4 py-3 sm:py-2.5 rounded-2xl text-xs font-bold transition-all whitespace-nowrap border ${
                showSourcingTransferOnly && sourcingReportType === 'current_exp'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-lg ring-2 ring-emerald-600/20'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100 shadow-sm'
              }`}
            >
              <Calendar className="w-4 h-4" />
              Sourcing: Exp1 Current Month ({currentExpSourcingCount})
            </button>

            <button
              onClick={() => handleSourcingToggle('next_exp')}
              className={`flex items-center justify-center gap-2 px-4 py-3 sm:py-2.5 rounded-2xl text-xs font-bold transition-all whitespace-nowrap border ${
                showSourcingTransferOnly && sourcingReportType === 'next_exp'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-lg ring-2 ring-emerald-600/20'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100 shadow-sm'
              }`}
            >
              <Calendar className="w-4 h-4" />
              Sourcing: Exp1 Next Month ({nextExpSourcingCount})
            </button>

            <button
              onClick={() => handleSourcingToggle('after_next_exp')}
              className={`flex items-center justify-center gap-2 px-4 py-3 sm:py-2.5 rounded-2xl text-xs font-bold transition-all whitespace-nowrap border ${
                showSourcingTransferOnly && sourcingReportType === 'after_next_exp'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-lg ring-2 ring-[#BCE2D3]'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100 shadow-sm'
              }`}
            >
              <Calendar className="w-4 h-4" />
              Sourcing: Exp1 Month After Next ({afterNextExpSourcingCount})
            </button>

            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center justify-center gap-2 px-4 py-3 sm:py-2.5 rounded-2xl text-xs font-bold transition-all whitespace-nowrap ${
                showFilters || stockFilter !== 'all' || classificationFilter !== null || typeFilter !== null || refFilter || expStart || expEnd
                  ? 'bg-[#141414] text-white shadow-lg'
                  : 'bg-[#141414]/5 text-[#141414]/60 hover:bg-[#141414]/10'
              }`}
            >
              <Filter className="w-4 h-4" />
              {showFilters ? 'Hide Filters' : 'Advanced Filters'}
            </button>
          </div>
        </div>

        {/* Active Filters Bar */}
        {(stockFilter !== 'all' || classificationFilter !== null || typeFilter !== null || refFilter || expStart || expEnd || showSourcingTransferOnly) && (
          <div className="flex flex-wrap items-center gap-2 p-3 bg-[#141414]/[0.02] rounded-2xl border border-[#141414]/5 animate-in slide-in-from-top-2">
            <span className="text-[9px] font-bold uppercase tracking-widest text-[#141414]/40 flex items-center gap-1">
              Active:
            </span>
            {stockFilter !== 'all' && (
              <span className="px-2 py-0.5 bg-white text-[#141414] rounded-md text-[9px] font-bold shadow-sm border border-[#141414]/5">
                Stock: {stockFilter === 'in' ? 'In Stock' : stockFilter === 'low' ? 'Low Stock' : 'Out of Stock'}
              </span>
            )}
            {classificationFilter !== null && (
              <span className="px-2 py-0.5 bg-white text-[#141414] rounded-md text-[9px] font-bold shadow-sm border border-[#141414]/5">
                Class: {classificationFilter === 'qatari' ? 'Qatari' : 'Restricted'}
              </span>
            )}
            {typeFilter !== null && (
              <span className="px-2 py-0.5 bg-white text-[#141414] rounded-md text-[9px] font-bold shadow-sm border border-[#141414]/5">
                Type: {typeFilter === 'generic' ? 'Generics' : 'Brands'}
              </span>
            )}
            {refFilter && (
              <span className="px-2 py-0.5 bg-white text-[#141414] rounded-md text-[9px] font-bold shadow-sm border border-[#141414]/5 flex items-center gap-1">
                <ThermometerSnowflake className="w-2.5 h-2.5 text-[#141414]/60" />
                Storage: Refrigerated
              </span>
            )}
            {(expStart || expEnd) && (
              <span className="px-2 py-0.5 bg-white text-[#141414] rounded-md text-[9px] font-bold shadow-sm border border-[#141414]/5">
                Exp Range: {expStart || '*'} to {expEnd || '*'}
              </span>
            )}
            {showSourcingTransferOnly && (
              <span className="px-2 py-0.5 bg-white text-emerald-700 rounded-md text-[9px] font-bold shadow-sm border border-emerald-200">
                Sourcing Plan: {
                  sourcingReportType === 'qoh' ? 'QOH Cross-Location Finder' :
                  sourcingReportType === 'current_exp' ? 'Exp1 Current Month' :
                  sourcingReportType === 'next_exp' ? 'Exp1 Next Month' :
                  'Exp1 Month After Next'
                }
              </span>
            )}
            <button 
              onClick={() => { setStockFilter('all'); setClassificationFilter(null); setTypeFilter(null); setRefFilter(false); setExpStart(''); setExpEnd(''); setShowSourcingTransferOnly(false); }}
              className="ml-auto text-[10px] font-bold text-red-500 hover:underline"
            >
              Clear All
            </button>
          </div>
        )}

        {/* Collapsible Filter Dropdown Container */}
        {showFilters && (
          <div className="bg-white p-5 rounded-2xl border border-[#141414]/10 shadow-md flex flex-col gap-5 animate-in slide-in-from-top-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              
              {/* Stock Status selector */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 ml-1">Stock Status</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => setStockFilter('all')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                      stockFilter === 'all'
                        ? 'bg-[#141414] text-white border-[#141414]'
                        : 'bg-white text-[#141414]/65 border-[#141414]/5 hover:bg-[#141414]/5'
                    }`}
                  >
                    All ({filterCounts.all})
                  </button>
                  {[
                    { id: 'in', label: 'In Stock', count: filterCounts.inStock, color: 'bg-emerald-500 text-white border-emerald-500' },
                    { id: 'low', label: 'Low Stock', count: filterCounts.lowStock, color: 'bg-amber-500 text-white border-amber-500' },
                    { id: 'out', label: 'Out of Stock', count: filterCounts.outOfStock, color: 'bg-red-500 text-white border-red-500' }
                  ].map(f => {
                    const active = stockFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => setStockFilter(f.id as any)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                          active ? f.color : 'bg-white text-[#141414]/65 border-[#141414]/10 hover:bg-[#141414]/5'
                        }`}
                      >
                        {f.label} ({f.count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Classification selector */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 ml-1">Classification</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'qatari', label: 'Qatari', count: filterCounts.qatari, color: 'bg-[#F27D26] text-white border-[#F27D26]' },
                    { id: 'restricted', label: 'Restricted', count: filterCounts.restricted, color: 'bg-blue-500 text-white border-blue-500' }
                  ].map(f => {
                    const active = classificationFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => {
                          setClassificationFilter(prev => prev === f.id ? null : f.id as any);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                          active ? f.color : 'bg-white text-[#141414]/65 border-[#141414]/10 hover:bg-[#141414]/5'
                        }`}
                      >
                        {f.label} ({f.count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Type Category selector */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 ml-1">Type</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'generic', label: 'Generics', count: filterCounts.generics, color: 'bg-yellow-500 text-white border-yellow-500' },
                    { id: 'brand', label: 'Brands', count: filterCounts.brands, color: 'bg-orange-500 text-white border-orange-500' }
                  ].map(f => {
                    const active = typeFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => {
                          setTypeFilter(prev => prev === f.id ? null : f.id as any);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                          active ? f.color : 'bg-white text-[#141414]/65 border-[#141414]/10 hover:bg-[#141414]/5'
                        }`}
                      >
                        {f.label} ({f.count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Refrigeration (Ref) Category */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 ml-1">Storage</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => setRefFilter(prev => !prev)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border flex items-center gap-1.5 ${
                      refFilter
                        ? 'bg-blue-500 text-white border-blue-500'
                        : 'bg-white text-[#141414]/65 border-[#141414]/10 hover:bg-[#141414]/5'
                    }`}
                  >
                    <ThermometerSnowflake className="w-3 h-3" />
                    Ref Storage ({filterCounts.refrigerated})
                  </button>
                </div>
              </div>

            </div>

            {/* Exp dates / reset in collapsible filters */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pt-4 border-t border-[#141414]/5">
              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 ml-1">
                  Exp. Range (Start)
                </label>
                <input
                  type="date"
                  value={expStart}
                  onChange={(e) => setExpStart(e.target.value)}
                  className="w-full px-4 py-2 bg-white border border-[#141414]/10 rounded-xl text-xs focus:ring-2 focus:ring-[#F27D26]/10 transition-all font-medium"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 ml-1">
                  Exp. Range (End)
                </label>
                <input
                  type="date"
                  value={expEnd}
                  onChange={(e) => setExpEnd(e.target.value)}
                  className="w-full px-4 py-2 bg-white border border-[#141414]/10 rounded-xl text-xs focus:ring-2 focus:ring-[#F27D26]/10 transition-all font-medium"
                />
              </div>

              {/* Stock Alert Threshold System */}
              <div className="space-y-1.5 p-3 bg-red-50/20 border border-red-100 rounded-xl">
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-[9px] font-bold uppercase tracking-widest text-[#141414]/60">
                    Stock Threshold Alert
                  </label>
                  <span className="px-1.5 py-0.5 bg-red-100 text-red-600 rounded text-[9px] font-black uppercase tracking-tight">
                    &lt; {stockAlertThreshold}% of MAX
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="5"
                    max="50"
                    step="5"
                    value={stockAlertThreshold}
                    onChange={(e) => setStockAlertThreshold(Number(e.target.value))}
                    className="flex-1 h-1 bg-[#141414]/15 rounded-lg appearance-none cursor-pointer accent-red-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOnlyThresholdAlerts(prev => !prev)}
                    className={`flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-[9px] font-bold transition-all border whitespace-nowrap ${
                      showOnlyThresholdAlerts
                        ? 'bg-red-500 text-white border-red-500 shadow-sm animate-pulse'
                        : 'bg-white text-red-600 border-red-200 hover:bg-red-50'
                    }`}
                  >
                    <AlertTriangle className="w-2.5 h-2.5" />
                    Alerts ({filterCounts.thresholdAlerts})
                  </button>
                </div>
              </div>

              <div className="flex items-end">
                <button
                  onClick={() => {
                    setStockFilter('all');
                    setClassificationFilter(null);
                    setTypeFilter(null);
                    setRefFilter(false);
                    setExpStart('');
                    setExpEnd('');
                    setSearchQuery('');
                    setShowSourcingTransferOnly(false);
                    setShowOnlyThresholdAlerts(false);
                  }}
                  className="w-full h-10 flex items-center justify-center gap-2 bg-red-50 text-red-500 border border-red-100 rounded-xl text-xs font-bold hover:bg-red-100 transition-all cursor-pointer"
                >
                  <XIcon className="w-4 h-4" />
                  Reset All Filters
                </button>
              </div>
            </div>

          </div>
        )}
      </div>

      {/* Sourcing Export Suite */}
      <div className="flex flex-col sm:flex-row justify-between items-center bg-[#141414]/[0.02] p-4 rounded-3xl border border-[#141414]/5 mb-4 gap-3">
        <span className="text-xs font-bold text-[#141414]/60">
          Showing {sortedMedications.length} items. Select format to export:
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={downloadInventoryCSV}
            className="px-3 py-2 bg-white hover:bg-[#141414]/5 text-[#141414]/80 text-xs font-bold border border-[#141414]/10 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
            Export CSV
          </button>
          <button
            onClick={downloadInventoryExcel}
            className="px-3 py-2 bg-white hover:bg-[#141414]/5 text-[#141414]/80 text-xs font-bold border border-[#141414]/10 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Export Excel
          </button>
          <button
            onClick={downloadInventoryPDF}
            className="px-3 py-2 bg-white hover:bg-[#141414]/5 text-[#141414]/80 text-xs font-bold border border-[#141414]/10 rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
          >
            <ClipboardList className="w-3.5 h-3.5 text-red-600" />
            Export PDF
          </button>
          <button
            onClick={() => setShowBrandGenericReport(true)}
            className="px-3 py-2 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white text-xs font-extrabold uppercase tracking-widest rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Brand vs Generic Report
          </button>
        </div>
      </div>

      {/* Complete Application Database Export */}
      <div className="bg-gradient-to-br from-emerald-50 to-teal-50/40 border border-emerald-500/15 p-6 rounded-3xl mb-4 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <h3 className="text-xs font-black uppercase tracking-wider text-emerald-900 flex items-center gap-2">
                Unified Application Database Backup
              </h3>
            </div>
            <p className="text-emerald-800/70 text-[11px] mt-0.5 font-medium">
              Download the entire repository of the application in a single multi-sheet Excel file. This backup includes all live medications inventory databases, logs of physical audits and variances, system-wide mismatch parameters config, and the registered pharmacists team roster.
            </p>
          </div>
          <button
            onClick={downloadCompleteDatabaseExcel}
            disabled={isExportingAllDb}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer self-start md:self-center"
          >
            {isExportingAllDb ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                <span>Compiling Database...</span>
              </>
            ) : (
              <>
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-100" />
                <span>Download Entire Database (Excel)</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Dynamic Temporary Mobile Sharing Hub */}
      <div className="bg-gradient-to-br from-blue-50 to-indigo-50/40 border border-blue-500/15 p-6 rounded-3xl mb-4 shadow-sm">
        <div className="flex flex-col md:flex-row gap-6 items-center justify-between">
          <div className="space-y-3 flex-1">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
              <h3 className="text-xs font-black uppercase tracking-wider text-blue-900 flex items-center gap-2">
                Temporary User Mobile Sharing Code
              </h3>
            </div>
            <p className="text-blue-800/70 text-[11px] font-medium leading-relaxed max-w-2xl">
              Want a temporary visitor, pharmacy inspector, or auditor to quickly check the application from their smartphone? They can scan this dynamically generated code with their personal phone camera to load the portal instantly. No pre-app link copying or complicated typing required!
            </p>
            <div className="flex gap-2 items-center max-w-md pt-1">
              <input 
                type="text" 
                readOnly 
                value={appUrl || 'Retrieving portal URL...'} 
                className="flex-1 bg-white border border-blue-500/10 text-[10px] font-mono px-3.5 py-2 rounded-xl text-blue-900 shadow-sm outline-none"
              />
              <button 
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(appUrl);
                    setCopiedUrl(true);
                    setTimeout(() => setCopiedUrl(false), 2000);
                  } catch (e) {
                    console.warn(e);
                  }
                }}
                className="px-3.5 py-2 bg-white hover:bg-blue-50 border border-blue-100 rounded-xl text-blue-600 font-bold text-xs active:scale-95 transition-all flex items-center gap-1 cursor-pointer shadow-sm"
                title="Copy Portal Link"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-blue-500" />}
                <span>{copiedUrl ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>
          
          <div className="flex flex-col items-center justify-center bg-white p-3.5 rounded-2xl shadow-sm border border-blue-500/10 shrink-0 select-none">
            {appUrl ? (
              <img 
                src={`https://api.qrserver.com/v1/create-qr-code/?size=130x130&data=${encodeURIComponent(appUrl)}&color=0284c7&bgcolor=ffffff&margin=5`}
                alt="Direct Mobile Access" 
                className="w-28 h-28 object-contain"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-28 h-28 bg-stone-50 rounded-xl flex items-center justify-center">
                <Loader2 className="w-6 h-6 text-blue-400 animate-spin" />
              </div>
            )}
            <span className="text-[8px] font-black uppercase tracking-widest text-blue-600/60 mt-2 flex items-center gap-1 justify-center">
              <QrCode className="w-3 h-3 text-blue-500" /> Scan to view
            </span>
          </div>
        </div>
      </div>

      {/* Bulk Location-Specific Export Center */}
      <div className="bg-white border border-[#141414]/10 p-5 rounded-3xl mb-4 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-[#141414]/70 flex items-center gap-2">
              <span className="flex h-1.5 w-1.5 rounded-full bg-[#F27D26]" />
              Per-Location Bulk Export Centre (Full Unfiltered Data)
            </h3>
            <p className="text-[#141414]/40 text-[11px] mt-0.5 font-medium">
              Download separate CSV, Excel, or PDF files for each individual pharmacy location in a single click, containing their entire unfiltered data.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={downloadAllLocationsCSV}
              className="px-3.5 py-2 bg-[#141414]/5 hover:bg-[#141414]/10 text-[#141414] rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
              <span>Download All Locations ({isMesaieedHidden ? '2' : '3'} CSVs)</span>
            </button>
            <button
              onClick={downloadAllLocationsExcel}
              className="px-3.5 py-2 bg-[#141414]/5 hover:bg-[#141414]/10 text-[#141414] rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>Download All Locations ({isMesaieedHidden ? '2' : '3'} Excels)</span>
            </button>
            <button
              onClick={downloadAllLocationsPDF}
              className="px-3.5 py-2 bg-[#141414]/5 hover:bg-[#141414]/10 text-[#141414] rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardList className="w-3.5 h-3.5 text-red-600" />
              <span>Download All Locations ({isMesaieedHidden ? '2' : '3'} PDFs)</span>
            </button>
          </div>
        </div>

        {/* Individual location download grid */}
        <div className={`grid grid-cols-1 ${isMesaieedHidden ? 'md:grid-cols-2' : 'md:grid-cols-3'} gap-3`}>
          {LOCATIONS.filter(loc => !(isMesaieedHidden && loc.id === PharmacyLocation.MESAIEED)).map(loc => {
            const medCount = (allMedications || []).filter(m => m.locationId === loc.id).length;
            
            // Calculate total values
            const locationMeds = (allMedications || []).filter(m => m.locationId === loc.id);
            const totalQohValue = locationMeds.reduce((sum, m) => {
              const medVal = typeof m.totalValue === 'number' ? m.totalValue : ((m.qoh || 0) * (m.averageCost || 0));
              return sum + (medVal || 0);
            }, 0);

            const locationAudits = (allAudits || []).filter(a => a.locationId === loc.id);
            const totalVarianceValue = locationAudits.reduce((sum, a) => {
              const med = (allMedications || []).find(m => m.itemCode === a.itemCode && m.locationId === loc.id);
              const cost = med ? (med.averageCost || 0) : 0;
              return sum + ((a.variance || 0) * cost);
            }, 0);

            const totalValueAfterVariance = totalQohValue + totalVarianceValue;

            return (
              <div key={loc.id} className="bg-white border border-[#141414]/10 rounded-2xl p-5 flex flex-col justify-between gap-3 shadow-sm hover:shadow-md transition-all">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold text-[#141414]/80 uppercase tracking-wide truncate">{loc.name.replace('Aw-', '')}</h4>
                    <span className="text-[10px] font-bold text-[#141414]/40 bg-[#141414]/5 px-2.5 py-0.5 rounded-full">
                      {medCount} medications
                    </span>
                  </div>

                  {/* Financial Values breakdown */}
                  <div className="mt-4 pt-3 border-t border-[#141414]/5 space-y-2">
                    <div className="flex justify-between items-center text-[11px]">
                      <span className="text-[#141414]/50 font-bold uppercase tracking-wider">Available QOH Value:</span>
                      <span className="font-mono font-bold text-[#141414]">
                        {new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(totalQohValue)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-[11px]">
                      <span className="text-[#141414]/50 font-bold uppercase tracking-wider">Inventory Variance Value:</span>
                      <span className={`font-mono font-black ${totalVarianceValue > 0 ? 'text-emerald-600' : totalVarianceValue < 0 ? 'text-red-500' : 'text-[#141414]/40'}`}>
                        {totalVarianceValue > 0 ? '+' : ''}
                        {new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(totalVarianceValue)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-[11px] pt-2 border-t border-dashed border-[#141414]/5">
                      <span className="text-[#141414]/70 font-black uppercase tracking-wider">Value After Variance:</span>
                      <span className="font-mono font-extrabold text-[#F27D26]">
                        {new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(totalValueAfterVariance)}
                      </span>
                    </div>
                  </div>
                </div>
                
                <div className="flex gap-1.5 mt-2 pt-2 border-t border-[#141414]/5">
                  <button
                    onClick={() => downloadFullLocationCSV(loc.id as PharmacyLocation)}
                    className="flex-1 py-1.5 border border-[#141414]/10 hover:bg-[#141414]/5 text-[#141414]/80 rounded-xl text-[10px] font-bold transition-all flex items-center justify-center gap-1 cursor-pointer"
                  >
                    CSV
                  </button>
                  <button
                    onClick={() => downloadFullLocationExcel(loc.id as PharmacyLocation)}
                    className="flex-1 py-1.5 border border-[#141414]/10 hover:bg-[#141414]/5 text-emerald-700/80 rounded-xl text-[10px] font-bold transition-all flex items-center justify-center gap-1 cursor-pointer"
                  >
                    Excel
                  </button>
                  <button
                    onClick={() => downloadFullLocationPDF(loc.id as PharmacyLocation)}
                    className="flex-1 py-1.5 border border-[#141414]/10 hover:bg-[#141414]/5 text-red-700/80 rounded-xl text-[10px] font-bold transition-all flex items-center justify-center gap-1 cursor-pointer"
                  >
                    PDF
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Stock Level Threshold Alert Banner */}
      {filterCounts.thresholdAlerts > 0 && (
        <motion.div 
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-4 bg-gradient-to-r from-red-50 to-orange-50 border border-red-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-sm"
        >
          <div className="flex items-center gap-3">
            <div className="p-2 bg-red-100 text-red-600 rounded-xl animate-bounce">
              <AlertTriangle className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <h4 className="text-xs font-black text-red-800 uppercase tracking-wider">Critical Inventory Alert</h4>
              <p className="text-xs text-red-700 font-medium">
                There are <strong className="font-extrabold">{filterCounts.thresholdAlerts}</strong> item(s) with stock levels below your set threshold of <strong className="font-extrabold">{stockAlertThreshold}%</strong> of MAX quantity.
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              setShowFilters(true);
              setShowOnlyThresholdAlerts(true);
            }}
            className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-black rounded-xl shadow-sm transition-all flex items-center gap-1 uppercase tracking-wider whitespace-nowrap cursor-pointer"
          >
            <Filter size={12} />
            Filter Alert Items
          </button>
        </motion.div>
      )}

      {/* Search Input directly above items table */}
      <div className="relative group mb-4">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#141414]/30 group-focus-within:text-[#F27D26] transition-colors" />
        <input
          type="text"
          placeholder="Search by code or name..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-11 pr-10 py-3 bg-white border border-[#141414]/10 rounded-2xl shadow-sm focus:ring-2 focus:ring-[#F27D26]/20 transition-all text-sm font-medium focus:border-transparent"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-4 top-1/2 -translate-y-1/2 p-1.5 hover:bg-[#141414]/5 rounded-lg text-[#141414]/40 transition-colors"
          >
            <XIcon size={16} />
          </button>
        )}
      </div>

      {/* Table Container */}
      <div className="bg-white rounded-3xl border border-[#141414]/10 shadow-sm overflow-hidden min-h-[400px]">
        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto max-h-[75vh]">
          <table className="w-full text-left">
            <thead className="sticky top-0 z-20 bg-white shadow-sm">
              <tr className="bg-[#141414]/5 text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 border-b border-[#141414]/10">
              <th 
                className="px-6 py-4 sticky top-0 bg-[#F9F9F9] cursor-pointer hover:bg-[#141414]/5 transition-colors"
                onClick={() => toggleSort('itemName')}
              >
                <div className="flex items-center gap-1">
                  Item Details
                  {sortField === 'itemName' && (
                    sortOrder === 'asc' ? <Sparkles className="w-3 h-3 text-[#F27D26]" /> : <RefreshCw className="w-3 h-3 text-[#F27D26]" />
                  )}
                </div>
              </th>
              <th 
                className="px-6 py-4 sticky top-0 bg-[#F9F9F9] cursor-pointer hover:bg-[#141414]/5 transition-colors"
                onClick={() => toggleSort('qoh')}
              >
                <div className="flex items-center gap-1">
                  Quantity on Hand
                  {sortField === 'qoh' && (
                    sortOrder === 'asc' ? <Sparkles className="w-3 h-3 text-[#F27D26]" /> : <RefreshCw className="w-3 h-3 text-[#F27D26]" />
                  )}
                </div>
              </th>
              <th 
                className="px-6 py-4 sticky top-0 bg-[#F9F9F9] cursor-pointer hover:bg-[#141414]/5 transition-colors"
                onClick={() => toggleSort('averageCost')}
              >
                <div className="flex items-center gap-1">
                  Average Cost
                  {sortField === 'averageCost' && (
                    sortOrder === 'asc' ? <Sparkles className="w-3 h-3 text-[#F27D26]" /> : <RefreshCw className="w-3 h-3 text-[#F27D26]" />
                  )}
                </div>
              </th>
              <th 
                className="px-6 py-4 sticky top-0 bg-[#F9F9F9] cursor-pointer hover:bg-[#141414]/5 transition-colors"
                onClick={() => toggleSort('totalValue')}
              >
                <div className="flex items-center gap-1">
                  Total Value
                  {sortField === 'totalValue' && (
                    sortOrder === 'asc' ? <Sparkles className="w-3 h-3 text-[#F27D26]" /> : <RefreshCw className="w-3 h-3 text-[#F27D26]" />
                  )}
                </div>
              </th>
              <th 
                className="px-6 py-4 sticky top-0 bg-[#F9F9F9] cursor-pointer hover:bg-[#141414]/5 transition-colors"
                onClick={() => toggleSort('minQty')}
              >
                <div className="flex items-center gap-1">
                  Min / Max
                  {sortField === 'minQty' && (
                    sortOrder === 'asc' ? <Sparkles className="w-3 h-3 text-[#F27D26]" /> : <RefreshCw className="w-3 h-3 text-[#F27D26]" />
                  )}
                </div>
              </th>
              <th 
                className="px-6 py-4 sticky top-0 bg-[#F9F9F9] cursor-pointer hover:bg-[#141414]/5 transition-colors"
                onClick={() => toggleSort('expiration1')}
              >
                <div className="flex items-center gap-1">
                  Expirations (1 / 2 / 3)
                  {sortField === 'expiration1' && (
                    sortOrder === 'asc' ? <Sparkles className="w-3 h-3 text-[#F27D26]" /> : <RefreshCw className="w-3 h-3 text-[#F27D26]" />
                  )}
                </div>
              </th>
              <th className="px-6 py-4 text-right sticky top-0 bg-[#F9F9F9]">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#141414]/5">
            {loading && (
              <tr>
                <td colSpan={7} className="px-6 py-10 text-center">
                  <Loader2 className="w-8 h-8 animate-spin mx-auto text-[#F27D26]" />
                </td>
              </tr>
            )}
            {/* Inline Add/Edit Form */}
            {false && (
              <tr className="bg-[#F27D26]/5 animate-in fade-in duration-300">
                <td className="px-6 py-4">
                  <div className="flex gap-4">
                    <div className="flex flex-col items-center gap-2">
                       <div className="w-16 h-16 bg-[#141414]/5 rounded-xl border border-[#141414]/10 flex items-center justify-center overflow-hidden relative group">
                         {form.imageUrl ? (
                           <>
                             <img src={form.imageUrl} alt="Preview" className="w-full h-full object-cover" />
                             <button 
                               onClick={() => setForm(prev => ({ ...prev, imageUrl: '' }))}
                               className="absolute inset-0 bg-black/60 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-[8px] font-bold"
                             >
                               REMOVE
                             </button>
                           </>
                         ) : (
                           <ImageIcon size={20} className="text-[#141414]/20" />
                         )}
                       </div>
                       <div className="flex gap-1">
                         <button 
                           onClick={() => startCamera()}
                           className="p-1.5 bg-[#141414]/5 hover:bg-[#141414]/10 rounded-lg text-[#141414]/40 hover:text-[#F27D26] transition-all"
                           title="Take Photo"
                         >
                           <Camera size={14} />
                         </button>
                         <label className="p-1.5 bg-[#141414]/5 hover:bg-[#141414]/10 rounded-lg text-[#141414]/40 hover:text-[#F27D26] transition-all cursor-pointer">
                           <ImageIcon size={14} />
                           <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleImageUpload} />
                         </label>
                       </div>
                    </div>
                    <div className="flex-1 space-y-2">
                      <input 
                        type="text" 
                        placeholder="Code" 
                        autoFocus
                        className="w-full text-xs font-mono p-1 border rounded"
                        value={form.itemCode}
                        onChange={e => setForm({...form, itemCode: e.target.value})}
                      />
                      <input 
                        type="text" 
                        placeholder="Item Name" 
                        className="w-full text-sm font-bold p-1 border rounded"
                        value={form.itemName}
                        onChange={e => setForm({...form, itemName: e.target.value})}
                      />
                      <input 
                        type="text" 
                        placeholder="Generic Name" 
                        className="w-full text-[10px] p-1 border rounded italic text-[#141414]/60"
                        value={form.generic}
                        onChange={e => setForm({...form, generic: e.target.value})}
                      />
                      <input 
                        type="text" 
                        placeholder="Linked Codes (To)" 
                        className="w-full text-[10px] p-1 border rounded text-[#F27D26] font-bold"
                        value={form.to}
                        onChange={e => setForm({...form, to: e.target.value})}
                      />
                      <div className="grid grid-cols-2 gap-2 mt-2">
                        <textarea 
                          placeholder="Indications (EN)" 
                          className="w-full text-[10px] p-1 border rounded h-12 bg-blue-50/30"
                          value={form.enIndications}
                          onChange={e => setForm({...form, enIndications: e.target.value})}
                        />
                        <textarea 
                          placeholder="دواعي الاستعمال (AR)" 
                          className="w-full text-[10px] p-1 border rounded h-12 bg-emerald-50/30 text-right"
                          dir="rtl"
                          value={form.arIndications}
                          onChange={e => setForm({...form, arIndications: e.target.value})}
                        />
                      </div>
                      <label className="flex items-center gap-2 cursor-pointer select-none mt-1">
                        <input 
                          type="checkbox" 
                          className="w-3 h-3 rounded text-[#F27D26] focus:ring-[#F27D26]/20 border-[#141414]/10"
                          checked={form.isRefrigerated}
                          onChange={e => setForm({...form, isRefrigerated: e.target.checked})}
                        />
                        <div className="flex items-center gap-1.5 px-2 py-0.5 bg-blue-50 text-blue-600 rounded text-[9px] font-black uppercase tracking-tighter border border-blue-100/50">
                          <ThermometerSnowflake size={10} className="text-blue-500" />
                          Refrigerated (2-8°C)
                        </div>
                      </label>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                       <input 
                         type="checkbox" 
                         id="isRefrigerated"
                         checked={form.isRefrigerated}
                         onChange={e => setForm({...form, isRefrigerated: e.target.checked})}
                         className="w-4 h-4 rounded border-[#141414]/10 text-[#F27D26] focus:ring-[#F27D26]/20"
                       />
                       <label htmlFor="isRefrigerated" className="text-[10px] font-bold text-[#141414]/60 uppercase tracking-widest flex items-center gap-1">
                          <ThermometerSnowflake size={12} className="text-blue-500" />
                          Refrigerated (2-8°C)
                       </label>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-[#141414]/40 uppercase tracking-widest">Qty:</span>
                    <input 
                      type="number" 
                      step="any"
                      className="w-20 p-1 border rounded text-sm"
                      value={form.qoh}
                      onChange={e => setForm({...form, qoh: e.target.value === '' ? 0 : parseFloat(e.target.value)})}
                    />
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-[#141414]/40 uppercase tracking-widest">Min:</span>
                      <input 
                        type="number" 
                        step="any"
                        className="w-20 p-1 border rounded text-sm"
                        value={form.minQty}
                        onChange={e => setForm({...form, minQty: e.target.value === '' ? 0 : parseFloat(e.target.value)})}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold text-[#141414]/40 uppercase tracking-widest">Max:</span>
                      <input 
                        type="number" 
                        step="any"
                        className="w-20 p-1 border rounded text-sm"
                        value={form.maxQty}
                        onChange={e => setForm({...form, maxQty: e.target.value === '' ? 0 : parseFloat(e.target.value)})}
                      />
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex gap-2 text-xs">
                    <input type="text" placeholder="Exp1" className="w-24 p-1 border rounded" value={form.expiration1} onChange={e => setForm({...form, expiration1: e.target.value})} />
                    <input type="text" placeholder="Exp2" className="w-24 p-1 border rounded" value={form.expiration2} onChange={e => setForm({...form, expiration2: e.target.value})} />
                    <input type="text" placeholder="Exp3" className="w-24 p-1 border rounded" value={form.expiration3} onChange={e => setForm({...form, expiration3: e.target.value})} />
                  </div>
                </td>
                <td className="px-6 py-4 text-right">
                  <div className="flex justify-end gap-2">
                    <button onClick={() => { setIsAdding(false); setEditingId(null); clearDraft(); }} className="p-1.5 bg-red-50 text-red-500 rounded-lg hover:bg-red-500 hover:text-white transition-colors"><XIcon className="w-4 h-4" /></button>
                    <button onClick={() => handleSave()} className="p-1.5 bg-green-50 text-green-500 rounded-lg hover:bg-green-500 hover:text-white transition-colors"><Check className="w-4 h-4" /></button>
                  </div>
                </td>
              </tr>
            )}
            {!loading && sortedMedications.length === 0 && (searchQuery || stockFilter !== 'all' || classificationFilter !== null || typeFilter !== null || refFilter || expStart || expEnd) && (
              <tr>
                <td colSpan={7} className="px-6 py-20 text-center">
                  <div className="flex flex-col items-center gap-2">
                    <Search className="w-8 h-8 text-[#141414]/10" />
                    <p className="text-sm font-bold text-[#141414]/40 italic">No products match your search or filter.</p>
                    <button 
                      onClick={() => {
                        setSearchQuery('');
                        setStockFilter('all');
                        setClassificationFilter(null);
                        setTypeFilter(null);
                        setRefFilter(false);
                        setExpStart('');
                        setExpEnd('');
                      }}
                      className="text-[10px] font-bold text-[#F27D26] hover:underline uppercase tracking-widest mt-2"
                    >
                      Clear all filters
                    </button>
                  </div>
                </td>
              </tr>
            )}
            {!loading && sortedMedications.map((med, idx) => {
              const isOutOfStock = med.qoh <= 0;
              const isLowStock = !isOutOfStock && med.maxQty > 0 && med.qoh < med.maxQty * 0.3;
              const isCriticalStock = !isOutOfStock && med.maxQty > 0 && (med.qoh / med.maxQty) * 100 < stockAlertThreshold;
              const parsedAdded = parseSafeDate(med.addedAt);
              const isNew = parsedAdded ? differenceInDays(new Date(), parsedAdded) < 10 : false;
              
              // Expiration check for highlighting
              const today = startOfToday();
              const dates = [med.expiration1, med.expiration2, med.expiration3]
                .map(parseExpDate)
                .filter(d => d !== null && !isBefore(d, today)) as Date[];
              
              let expirationAlertClass = '';
              if (dates.length > 0) {
                const nextExp = new Date(Math.min(...dates.map(d => d.getTime())));
                const daysLeft = differenceInDays(nextExp, today);
                if (daysLeft <= 15) {
                  expirationAlertClass = 'bg-red-100/80';
                } else if (daysLeft <= 30) {
                  expirationAlertClass = 'bg-yellow-100/80';
                }
              }
              
              return (
                <tr key={`${med.id || 'med'}-${med.locationId || ''}-${idx}`} className={`group hover:bg-[#141414]/[0.02] transition-colors ${expirationAlertClass || (isOutOfStock ? 'bg-red-50/50' : isCriticalStock ? 'bg-red-50/20 border-l-4 border-red-500' : isLowStock ? 'bg-amber-50/30' : '')}`}>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-4">
                      {med.imageUrl ? (
                        <button 
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedImage(med.imageUrl!);
                          }}
                          className="w-10 h-10 bg-[#141414]/5 rounded-xl border border-[#141414]/10 overflow-hidden hover:scale-105 transition-transform flex-shrink-0"
                          title="Click to zoom photo"
                        >
                          <img src={med.imageUrl} alt={med.itemName} className="w-full h-full object-cover" />
                        </button>
                      ) : (
                        <div className="w-10 h-10 bg-[#141414]/5 rounded-xl border border-[#141414]/10 flex flex-shrink-0 items-center justify-center">
                          <ImageIcon size={18} className="text-[#141414]/10" />
                        </div>
                      )}
                      
                      <div className="flex flex-col">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono font-bold text-[#141414]/40">{med.itemCode}</span>
                        {isNew ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-[1px] bg-[#F27D26]/10 text-[#F27D26] text-[8px] font-extrabold rounded-full tracking-tight whitespace-nowrap">
                            <Sparkles className="w-2 h-2" />
                            NEW
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-[#141414]/20">-</span>
                        )}
                      </div>
                      <button 
                        onClick={() => setSelectedMedForLookup(med)}
                        className="flex flex-col items-start gap-0.5 group/name"
                      >
                        <span className="text-sm font-bold text-[#141414] group-hover/name:text-[#F27D26] transition-colors text-left">{med.itemName}</span>
                        {med.isRefrigerated && (
                          <div className="flex items-center gap-1.5 px-2 py-1 bg-blue-100 text-blue-700 rounded-lg text-[10px] font-black uppercase tracking-tight w-fit border border-blue-200 shadow-sm mt-1">
                            <ThermometerSnowflake size={12} className="text-blue-600 animate-pulse" />
                            REFRIGERATED
                          </div>
                        )}
                        {med.generic && (
                          <span className="text-[10px] italic text-[#141414]/40 leading-tight group-hover/name:text-[#F27D26]/60 transition-colors text-left">
                            {med.generic}
                          </span>
                        )}
                        <div className="flex flex-wrap gap-1 mt-1.5" onClick={(e) => e.stopPropagation()}>
                          <span className="text-[9px] font-bold uppercase tracking-wider text-[#141414]/40 self-center">Other locations:</span>
                          {getOtherLocationsAvailability(med.itemCode, selectedLocation, true)}
                        </div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {med.restriction && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[8px] font-bold bg-[#141414]/5 text-[#141414]/60 border border-[#141414]/10 uppercase tracking-tight">
                              {med.restriction}
                            </span>
                          )}
                          {med.qatari && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[8px] font-bold bg-[#F27D26]/10 text-[#F27D26] border border-[#F27D26]/10 uppercase tracking-tight">
                              {med.qatari.trim().toUpperCase() === 'TRUE' ? 'Qatari' : `Qatar: ${med.qatari}`}
                            </span>
                          )}
                        </div>
                        {med.to && (
                          <div 
                            onClick={(e) => { e.stopPropagation(); setSelectedMedForLinks(med); }}
                            className="flex items-center gap-1 mt-0.5 cursor-pointer hover:bg-[#F27D26]/5 p-1 -m-1 rounded transition-colors"
                          >
                             <div className="w-1 h-1 rounded-full bg-[#F27D26] animate-pulse" />
                             <span className="text-[8px] font-black text-[#F27D26] uppercase tracking-tighter">Linked items available</span>
                          </div>
                        )}
                      </button>
                    </div>
                  </div>
                </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-col">
                      <div className="flex items-center gap-2">
                        <span className={`text-sm font-bold ${isOutOfStock ? 'text-red-600' : isCriticalStock ? 'text-red-600 font-extrabold animate-pulse' : isLowStock ? 'text-amber-600' : 'text-emerald-600'}`}>{formatNumber(med.qoh)}</span>
                        <div className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[8px] font-bold uppercase tracking-wider ${
                          isOutOfStock ? 'bg-red-100 text-red-600' : isCriticalStock ? 'bg-red-600 text-white shadow-sm animate-pulse' : isLowStock ? 'bg-amber-100 text-amber-600' : 'bg-emerald-100 text-emerald-600'
                        }`}>
                          {isOutOfStock ? (
                            <>
                              <AlertCircle size={8} />
                              Out of Stock
                            </>
                          ) : isCriticalStock ? (
                            <>
                              <AlertTriangle size={8} className="text-white" />
                              Critical Alert
                            </>
                          ) : isLowStock ? (
                            <>
                              <AlertCircle size={8} />
                              Low Stock
                            </>
                          ) : (
                            <>
                              <CheckCircle2 size={8} className="text-emerald-500" />
                              In Stock
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 font-mono text-xs text-[#141414]/70">
                    {med.averageCost !== undefined && med.averageCost !== null ? (
                      <span>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(med.averageCost)}</span>
                    ) : (
                      <span className="text-[#141414]/20">-</span>
                    )}
                  </td>
                  <td className="px-6 py-4 font-mono text-xs font-bold text-[#141414]/80">
                    {med.totalValue !== undefined && med.totalValue !== null ? (
                      <span>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(med.totalValue)}</span>
                    ) : (
                      <span className="text-[#141414]/20">-</span>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-col text-[10px] font-bold uppercase tracking-widest text-[#141414]/40">
                      <span>Min: <span className="text-[#141414]">{formatNumber(med.minQty)}</span></span>
                      <span>Max: <span className="text-[#141414]">{formatNumber(med.maxQty)}</span></span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                  <div className="flex gap-2 font-mono text-[10px]">
                    <span className={`px-2 py-0.5 rounded font-bold ${getExpirationColor(med.expiration1)}`}>{formatExpirationDate(med.expiration1) || '-'}</span>
                    <span className="bg-[#141414]/5 px-1.5 py-0.5 rounded italic">{formatExpirationDate(med.expiration2) || '-'}</span>
                    <span className="bg-[#141414]/5 px-1.5 py-0.5 rounded italic">{formatExpirationDate(med.expiration3) || '-'}</span>
                  </div>
                </td>
                <td className="px-6 py-4 text-right">
                  <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        startEdit(med);
                      }} 
                      className="p-1.5 hover:bg-black rounded-lg hover:text-white transition-colors"
                      title="Edit Item"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setForm(med);
                        setEditingId(med.id);
                        setIsAdding(false);
                        setIsDirectRowCamera(true);
                        setIsCapturing(true);
                        startCamera();
                      }} 
                      className={`p-1.5 rounded-lg hover:text-white transition-all ${med.imageUrl ? 'hover:bg-[#F27D26] text-[#141414]/40' : 'hover:bg-[#F27D26] text-[#F27D26] animate-pulse'}`}
                      title={med.imageUrl ? "Update Photo" : "Add Photo"}
                    >
                      <Camera size={14} />
                    </button>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(med.id);
                      }} 
                      className="p-1.5 hover:bg-red-500 rounded-lg hover:text-white transition-colors"
                      title="Delete Item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
            
            {!loading && medications.length === 0 && !isAdding && (
              <tr>
                <td colSpan={7} className="px-6 py-20 text-center text-[#141414]/20 font-bold italic">
                  No medications in this location yet. Use "+" to add some!
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden divide-y divide-[#141414]/5">
        {loading && (
          <div className="p-10 flex flex-col items-center justify-center gap-4">
            <Loader2 className="w-8 h-8 animate-spin text-[#F27D26]" />
            <p className="text-[10px] font-bold text-[#141414]/40 uppercase tracking-widest">Loading Items...</p>
          </div>
        )}

         {!loading && sortedMedications.length === 0 && (searchQuery || stockFilter !== 'all' || classificationFilter !== null || typeFilter !== null || refFilter || expStart || expEnd) && (
            <div className="p-16 text-center flex flex-col items-center gap-3">
              <Search className="w-10 h-10 text-[#141414]/10" />
              <p className="font-bold text-[#141414]/40 uppercase tracking-widest text-xs leading-relaxed px-4">
                No medications match your <br/> current search criteria
              </p>
              <button 
                 onClick={() => {
                   setSearchQuery('');
                   setStockFilter('all');
                   setClassificationFilter(null);
                   setTypeFilter(null);
                   setRefFilter(false);
                   setExpStart('');
                   setExpEnd('');
                 }}
                 className="mt-2 px-6 py-2.5 bg-[#F27D26]/10 text-[#F27D26] rounded-full text-[10px] font-bold uppercase tracking-widest"
              >
                 Reset Search
              </button>
            </div>
         )}
        
        {!loading && sortedMedications.map((med, idx) => {
          const isOutOfStock = med.qoh <= 0;
          const isLowStock = !isOutOfStock && med.maxQty > 0 && med.qoh < med.maxQty * 0.3;
          const isCriticalStock = !isOutOfStock && med.maxQty > 0 && (med.qoh / med.maxQty) * 100 < stockAlertThreshold;
          const parsedAdded = parseSafeDate(med.addedAt);
          const isNew = parsedAdded ? differenceInDays(new Date(), parsedAdded) < 10 : false;
          
          return (
            <motion.div 
              layout
              key={`${med.id || 'med'}-${med.locationId || ''}-${idx}`} 
              className={`p-4 space-y-4 ${isOutOfStock ? 'bg-red-50/50' : isCriticalStock ? 'bg-red-50/20 border-l-4 border-red-500' : isLowStock ? 'bg-amber-50/30' : ''}`}
              onClick={() => startEdit(med)}
            >
              <div className="flex justify-between items-start">
                <div className="flex gap-4">
                  {med.imageUrl && (
                    <button 
                      onClick={() => setSelectedImage(med.imageUrl!)}
                      className="w-12 h-12 bg-[#141414]/5 rounded-xl border border-[#141414]/10 overflow-hidden hover:scale-105 transition-transform flex-shrink-0"
                    >
                      <img src={med.imageUrl} alt={med.itemName} className="w-full h-full object-cover" />
                    </button>
                  )}
                  <div className="space-y-1">
                    <div className="flex flex-col">
                      <div className="flex items-center gap-2">
                        <button 
                          onClick={() => setSelectedMedForLookup(med)}
                          className="font-bold text-[#141414] leading-tight text-left hover:text-[#F27D26] transition-colors flex flex-col items-start gap-1"
                        >
                          {med.itemName}
                          {med.isRefrigerated && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-600 text-white rounded-full text-[9px] font-black uppercase tracking-tight shadow-md border border-white/20">
                              <ThermometerSnowflake size={10} />
                              REF
                            </span>
                          )}
                        </button>
                      {isNew && (
                        <span className="px-1.5 py-0.5 bg-[#F27D26]/10 text-[#F27D26] rounded text-[8px] font-black uppercase tracking-widest whitespace-nowrap">
                          NEW
                        </span>
                      )}
                      {med.to && (
                        <ArrowLeftRight size={10} className="text-[#F27D26] animate-pulse" />
                      )}
                    </div>
                    {med.generic && (
                      <button 
                        onClick={() => med.to ? setSelectedMedForLinks(med) : null}
                        className="text-[10px] italic text-[#141414]/40 leading-tight text-left hover:text-[#F27D26] transition-colors"
                      >
                        {med.generic}
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] font-mono text-[#141414]/40 uppercase tracking-widest">{med.itemCode}</p>
                  <div className="flex flex-wrap gap-1 mt-1.5 mb-1 bg-[#141414]/[0.02] p-1.5 rounded-lg border border-[#141414]/5" onClick={(e) => e.stopPropagation()}>
                    <span className="text-[9px] font-bold uppercase tracking-wider text-[#141414]/40 self-center">Other locations:</span>
                    {getOtherLocationsAvailability(med.itemCode, selectedLocation, true)}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => startEdit(med)} className="p-2 bg-[#141414]/5 rounded-lg text-[#141414]/40"><Edit2 className="w-3.5 h-3.5" /></button>
                <button onClick={() => handleDelete(med.id)} className="p-2 bg-red-50 rounded-lg text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <p className="text-[8px] font-bold uppercase tracking-widest text-[#141414]/40">Stock Status</p>
                  <div className="flex items-center gap-2">
                    <span className={`text-xl font-black ${
                      isOutOfStock 
                        ? 'text-red-600' 
                        : isCriticalStock
                        ? 'text-red-600 font-extrabold animate-pulse'
                        : isLowStock 
                        ? 'text-amber-600' 
                        : 'text-emerald-600'
                    }`}>{formatNumber(med.qoh)}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold uppercase whitespace-nowrap ${
                      isOutOfStock ? 'bg-red-100 text-red-600' : isCriticalStock ? 'bg-red-600 text-white shadow-sm animate-pulse' : isLowStock ? 'bg-amber-100 text-amber-600' : 'bg-emerald-100 text-emerald-600'
                    }`}>
                      {isOutOfStock ? 'Out of Stock' : isCriticalStock ? 'Critical Alert' : isLowStock ? 'Low Stock' : 'In Stock'}
                    </span>
                  </div>
                </div>
                <div className="flex flex-col justify-center border-l border-[#141414]/10 pl-4">
                   <div className="flex items-center gap-4 text-[10px] font-bold">
                     <div className="flex flex-col">
                       <span className="text-[#141414]/40 text-[8px] uppercase">Min</span>
                       <span>{formatNumber(med.minQty)}</span>
                     </div>
                     <div className="flex flex-col">
                       <span className="text-[#141414]/40 text-[8px] uppercase">Max</span>
                       <span>{formatNumber(med.maxQty)}</span>
                     </div>
                   </div>
                </div>
              </div>

              <div className="flex justify-between items-center px-3 py-2 text-[10px] bg-[#141414]/[0.01] rounded-xl border border-[#141414]/5 text-[#141414]/60">
                <div>
                  <span className="font-bold uppercase text-[8px] tracking-wider text-[#141414]/40 mr-1">Avg Cost:</span>
                  <span className="font-mono font-semibold text-[#141414]">
                    {med.averageCost !== undefined && med.averageCost !== null ? (
                      new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(med.averageCost)
                    ) : (
                      '-'
                    )}
                  </span>
                </div>
                <div>
                  <span className="font-bold uppercase text-[8px] tracking-wider text-[#141414]/40 mr-1">Total Value:</span>
                  <span className="font-mono font-bold text-[#141414]">
                    {med.totalValue !== undefined && med.totalValue !== null ? (
                      new Intl.NumberFormat('en-US', { style: 'currency', currency: 'QAR' }).format(med.totalValue)
                    ) : (
                      '-'
                    )}
                  </span>
                </div>
              </div>

              <div className="bg-[#141414]/[0.03] p-2 rounded-xl">
                 <p className="text-[8px] font-bold uppercase tracking-widest text-[#141414]/40 mb-1 ml-1">Expirations</p>
                 <div className="flex gap-2 font-mono text-[9px]">
                   <span className="flex-1 bg-white px-2 py-1.5 rounded border border-[#141414]/5 text-center">{formatExpirationDate(med.expiration1) || '-'}</span>
                   <span className="flex-1 bg-white px-2 py-1.5 rounded border border-[#141414]/5 text-center">{formatExpirationDate(med.expiration2) || '-'}</span>
                   <span className="flex-1 bg-white px-2 py-1.5 rounded border border-[#141414]/5 text-center">{formatExpirationDate(med.expiration3) || '-'}</span>
                 </div>
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>

      <AnimatePresence>
        {(isAdding || (editingId && !isDirectRowCamera)) && (
          <MedicationFormModal
            isOpen={true}
            onClose={() => {
              setIsAdding(false);
              setEditingId(null);
              clearDraft();
              setForm({ 
                itemCode: '', itemName: '', generic: '', to: '', qoh: 0, minQty: 0, maxQty: 0, 
                expiration1: '', expiration2: '', expiration3: '', imageUrl: '', isRefrigerated: false,
                enIndications: '', arIndications: '', hiIndications: '', urIndications: '', mlIndications: '', bnIndications: '', tlIndications: ''
              });
            }}
            onSave={async (data) => {
              // Check for duplicate item code within the same location
              const formattedCode = data.itemCode.trim().toLowerCase();
              const isDuplicate = medications.some(m => 
                m.itemCode.trim().toLowerCase() === formattedCode && 
                m.id !== editingId
              );

              if (isDuplicate) {
                throw new Error(`Duplicate Item Code: "${data.itemCode}" already exists in this location.`);
              }

              setError(null);
              
              // Auto-translate if only EN provided
              const dataToSave = { ...data };
              if (dataToSave.enIndications && !dataToSave.hiIndications) {
                try {
                  const trans = await translateIndications(dataToSave.enIndications!, ['hi', 'ur', 'ml', 'bn', 'tl']);
                  dataToSave.hiIndications = trans?.hi || '';
                  dataToSave.urIndications = trans?.ur || '';
                  dataToSave.mlIndications = trans?.ml || '';
                  dataToSave.bnIndications = trans?.bn || '';
                  dataToSave.tlIndications = trans?.tl || '';
                } catch (e) {
                  console.warn("Manual translation failed", e);
                }
              }

              if (editingId) {
                await medicationOps.update(editingId, dataToSave);
              } else {
                await medicationOps.add({
                  ...dataToSave,
                  locationId: selectedLocation,
                } as any);
              }
              
              await refresh();
              setEditingId(null);
              setIsAdding(false);
              setForm({ 
                itemCode: '', itemName: '', generic: '', to: '', qoh: 0, minQty: 0, maxQty: 0, 
                expiration1: '', expiration2: '', expiration3: '', imageUrl: '', isRefrigerated: false,
                enIndications: '', arIndications: '', hiIndications: '', urIndications: '', mlIndications: '', bnIndications: '', tlIndications: ''
              });
              clearDraft();
            }}
            onDelete={handleDelete}
            initialData={form}
            isAdding={isAdding}
            locationId={selectedLocation}
            onStartCapture={() => {
              setIsCapturing(true);
              startCamera();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showCorrectionModal && selectedMedForEdit && (
          <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-6 bg-black/40 backdrop-blur-sm overflow-y-auto">
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="bg-white p-6 md:p-8 rounded-t-[2.5rem] md:rounded-3xl shadow-2xl max-w-sm w-full max-h-[92vh] overflow-y-auto flex flex-col"
            >
              <div className="flex justify-between items-center mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-[#F27D26]/10 text-[#F27D26] rounded-xl flex items-center justify-center font-black">
                    QTY
                  </div>
                  <div>
                    <h3 className="text-xl font-bold">Correction Window</h3>
                    <p className="text-[10px] font-bold text-[#141414]/40 uppercase tracking-widest">{selectedMedForEdit.itemName}</p>
                  </div>
                </div>
                <button 
                  onClick={() => setShowCorrectionModal(false)}
                  className="p-2 hover:bg-[#141414]/5 rounded-full transition-colors"
                >
                  <XIcon className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 mb-2 ml-1">Min Quantity</label>
                    <input 
                      type="number"
                      value={editMin}
                      onChange={(e) => setEditMin(e.target.value)}
                      className="w-full px-4 py-3 bg-[#141414]/5 border-none rounded-xl focus:ring-2 focus:ring-[#F27D26]/20 transition-all font-bold"
                      placeholder="Min"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-[#141414]/40 mb-2 ml-1">Max Quantity</label>
                    <input 
                      type="number"
                      value={editMax}
                      onChange={(e) => setEditMax(e.target.value)}
                      className="w-full px-4 py-3 bg-[#141414]/5 border-none rounded-xl focus:ring-2 focus:ring-[#F27D26]/20 transition-all font-bold"
                      placeholder="Max"
                    />
                  </div>
                </div>

                <div className="p-4 bg-[#F27D26]/5 rounded-2xl space-y-2">
                  <div className="flex justify-between text-[10px] font-bold uppercase tracking-widest text-[#141414]/40">
                    <span>Item Code</span>
                    <span className="text-[#141414] font-mono">{selectedMedForEdit.itemCode}</span>
                  </div>
                  <div className="flex justify-between text-[10px] font-bold uppercase tracking-widest text-[#141414]/40">
                    <span>Current QOH</span>
                    <span className="text-[#141414] font-bold">{formatNumber(selectedMedForEdit.qoh)}</span>
                  </div>
                </div>

                <div className="flex gap-3 pt-2">
                  <button 
                    onClick={() => setShowCorrectionModal(false)}
                    className="flex-1 py-3 bg-[#141414]/5 text-[#141414]/60 rounded-xl font-bold hover:bg-[#141414]/10 transition-all"
                  >
                    Cancel
                  </button>
                  <button 
                    onClick={saveCorrection}
                    disabled={isUpdating}
                    className="flex-1 py-3 bg-[#141414] text-white rounded-xl font-bold hover:bg-[#F27D26] transition-all flex items-center justify-center gap-2"
                  >
                    {isUpdating ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Apply Sync'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Camera Capture Modal */}
      <AnimatePresence>
        {isCapturing && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/90 backdrop-blur-sm shadow-2xl">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative w-full max-w-lg bg-[#141414] rounded-3xl overflow-hidden flex flex-col"
            >
              <div className="p-4 flex justify-between items-center bg-[#141414]/50 border-b border-white/10">
                 <div className="flex items-center gap-3">
                   <div className="p-2 bg-[#F27D26]/20 rounded-xl text-[#F27D26]">
                     <Camera size={20} />
                   </div>
                   <h3 className="text-white font-bold">Capture Item Photo</h3>
                 </div>
                 <button 
                   onClick={stopCamera}
                   className="p-2 hover:bg-white/10 rounded-full text-white/40 transition-colors"
                 >
                   <XIcon size={20} />
                 </button>
              </div>
              
              <div className="relative aspect-square bg-black overflow-hidden flex items-center justify-center">
                  {isCapturing && error && (
                    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center p-8 text-center bg-black/90 animate-in fade-in zoom-in duration-300">
                      <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center text-red-500 mb-4 animate-pulse">
                        <AlertCircle size={32} />
                      </div>
                      <p className="text-white text-sm font-bold leading-relaxed mb-6 max-w-xs">{error}</p>
                      
                      <div className="flex flex-col gap-3 w-full max-w-xs">
                        <button 
                          onClick={() => {
                            setError(null);
                            startCamera();
                          }} 
                          className="w-full py-4 bg-[#F27D26] text-white rounded-2xl text-xs font-bold hover:scale-[1.02] active:scale-[0.98] transition-all shadow-lg shadow-[#F27D26]/20 flex items-center justify-center gap-2"
                        >
                          <RefreshCw size={14} />
                          TRY AGAIN
                        </button>
                        
                        <a 
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full py-4 bg-white/10 text-white/60 rounded-2xl text-xs font-bold hover:bg-white/10 hover:text-white transition-all flex items-center justify-center gap-2"
                        >
                          <Cloud className="w-4 h-4" />
                          OPEN IN NEW TAB
                        </a>

                        <button 
                          onClick={stopCamera} 
                          className="w-full py-2 text-white/40 text-[10px] font-bold hover:text-white transition-colors"
                        >
                          CLOSE CAMERA
                        </button>
                      </div>
                    </div>
                  )}

                 <div className="relative w-full h-full">
                   {capturedImage && (
                     <img 
                       src={capturedImage} 
                       alt="Captured" 
                       className="absolute inset-0 w-full h-full object-cover z-10 animate-in fade-in duration-300" 
                     />
                   )}
                   <video 
                     ref={videoRef}
                     autoPlay
                     playsInline
                     muted
                     onPlay={() => setIsStreamActive(true)}
                     onPlaying={() => setIsStreamActive(true)}
                     className={`w-full h-full object-cover transition-opacity duration-300 ${capturedImage ? 'opacity-0' : 'opacity-100'}`}
                   />
                 </div>
                 <canvas ref={canvasRef} className="hidden" />
                 
                 {/* Safari Play Button Overlay */}
                  {/* UI Overlays: Loading & Safari Kickstart */}
                  {!isStreamActive && !error && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-black/60 backdrop-blur-md z-30 text-center">
                      <div className="flex flex-col items-center gap-3">
                         <Loader2 className="w-8 h-8 text-[#F27D26] animate-spin" />
                         <div className="space-y-1">
                           <p className="text-[10px] font-bold text-white/60 uppercase tracking-widest animate-pulse">Initializing Lens...</p>
                           <p className="text-[9px] text-white/30 uppercase tracking-widest">Connect cloud stream</p>
                         </div>
                      </div>
                      
                      <div className="flex flex-col items-center gap-4 mt-2">
                        <button 
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (videoRef.current) {
                              if (!cameraStreamRef.current) {
                                startCamera();
                              } else {
                                videoRef.current.play()
                                  .then(() => setIsStreamActive(true))
                                  .catch(err => {
                                    console.error("Manual play failed:", err);
                                    startCamera();
                                  });
                              }
                            } else {
                              startCamera();
                            }
                          }}
                          className="px-8 py-4 bg-[#F27D26] text-white rounded-full font-bold text-xs shadow-2xl active:scale-95 transition-all flex items-center gap-3 border border-white/20"
                        >
                          <Camera size={16} />
                          TAP TO START CAMERA
                        </button>
                        <p className="text-[9px] text-white/20 uppercase tracking-widest max-w-[200px] leading-relaxed">
                          Safari/iOS requires a manual touch if autoplay is blocked
                        </p>
                      </div>
                    </div>
                  )}
                  
                  {isCapturing && isStreamActive && (
                    <div className="absolute top-4 right-4 z-20">
                      <a 
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 p-2 bg-black/40 hover:bg-black/60 rounded-lg text-[10px] font-bold text-white/60 hover:text-white transition-all backdrop-blur-md border border-white/10"
                        title="If camera is black, open in new tab"
                      >
                        <Cloud size={14} />
                        NEW TAB
                      </a>
                    </div>
                 )}
                 
                 {/* Safe zone overlay */}
                 <div className="absolute inset-8 border-2 border-[#F27D26]/50 rounded-2xl pointer-events-none after:content-[''] after:absolute after:inset-0 after:border after:border-[#F27D26]/20 after:rounded-2xl after:scale-95" />
              </div>

              <div className="p-8 flex flex-col items-center gap-6 bg-[#141414]">
                {capturedImage ? (
                  <div className="flex gap-4 w-full">
                    <button 
                      onClick={() => {
                        setCapturedImage(null);
                        // Ensure video starts playing again if it was paused
                        if (videoRef.current) {
                          videoRef.current.play().catch(err => {
                            console.warn("Retake: Play failed", err);
                            startCamera(); // Fallback if it totally lost the stream
                          });
                        }
                      }}
                      className="flex-1 py-4 bg-white/10 text-white rounded-2xl flex items-center justify-center gap-3 hover:bg-white/20 transition-all font-bold text-xs"
                    >
                      <RotateCcw size={16} />
                      RETAKE
                    </button>
                    <button 
                      onClick={async () => {
                        if (isDirectRowCamera && editingId) {
                          try {
                            await medicationOps.update(editingId, { imageUrl: capturedImage || '' });
                            setSuccess("Item photo updated successfully!");
                            await refresh();
                          } catch (err: any) {
                            setError(`Failed to update photo: ${err.message}`);
                          }
                          setEditingId(null);
                          setIsDirectRowCamera(false);
                        } else {
                          setForm(prev => ({ ...prev, imageUrl: capturedImage || '' }));
                        }
                        stopCamera();
                      }}
                      className="flex-1 py-4 bg-[#F27D26] text-white rounded-2xl flex items-center justify-center gap-3 shadow-lg shadow-[#F27D26]/20 transition-all font-bold text-xs"
                    >
                      <Check size={16} />
                      USE PHOTO
                    </button>
                  </div>
                ) : (
                  <>
                    <button 
                      onClick={capturePhoto}
                      className="w-20 h-20 bg-white rounded-full flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-xl shadow-white/10 group"
                    >
                      <div className="w-16 h-16 border-4 border-[#141414] rounded-full flex items-center justify-center bg-white group-hover:bg-[#F27D26]/5 group-active:bg-[#F27D26]/10 transition-colors">
                        <Camera className="w-8 h-8 text-[#141414]" />
                      </div>
                    </button>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-[0.2em]">Click to capture</p>
                  </>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Global Reset Confirmation Modal */}
      <AnimatePresence>
        {isResetModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-end md:items-center justify-center p-0 md:p-4 overflow-hidden">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!isResetting) {
                  setIsResetModalOpen(false);
                  setResetPassword('');
                  setResetError('');
                }
              }}
              className="absolute inset-0 bg-red-950/20 backdrop-blur-md"
            />
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="relative w-full max-w-md bg-white p-6 md:p-8 rounded-t-[2.5rem] md:rounded-[32px] shadow-2xl border border-red-100 space-y-6"
            >
              <div className="flex flex-col items-center text-center space-y-4">
                <div className="w-20 h-20 bg-red-100 rounded-full flex items-center justify-center text-red-600 animate-pulse">
                  <AlertTriangle size={40} />
                </div>
                <div className="space-y-1">
                  <h3 className="text-2xl font-bold text-[#141414]">Master System Reset</h3>
                  <p className="text-sm text-[#141414]/60">
                    This will wipe all data across Adult, Pediatric, and Mesaieed pharmacies.
                  </p>
                </div>
              </div>

              <div className="space-y-4 pt-4 border-t border-[#141414]/5">
                <div className="space-y-2">
                  <label className="block text-xs font-bold uppercase tracking-widest text-[#141414]/40 ml-1">
                    Re-enter Admin Password
                  </label>
                  <input 
                    type="password"
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-5 py-4 bg-[#141414]/5 border border-transparent rounded-2xl focus:bg-white focus:border-red-500 transition-all font-bold tracking-widest"
                    autoFocus
                  />
                </div>

                {resetError && (
                  <motion.p 
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="text-red-500 text-xs font-bold ml-1 text-center"
                  >
                    {resetError}
                  </motion.p>
                )}

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <button 
                    onClick={() => {
                      setIsResetModalOpen(false);
                      setResetPassword('');
                      setResetError('');
                    }}
                    disabled={isResetting}
                    className="py-4 bg-[#141414]/5 rounded-2xl text-sm font-bold hover:bg-[#141414]/10 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button 
                    onClick={handleSystemReset}
                    disabled={!resetPassword || isResetting}
                    className="py-4 bg-red-600 text-white rounded-2xl text-sm font-bold hover:bg-red-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isResetting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                    Wipe Data
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {selectedMedForLinks && (
          <LinkedItemsModal 
            medication={selectedMedForLinks}
            allMedications={medications}
            onClose={() => setSelectedMedForLinks(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedImage && (
          <div 
            className="fixed inset-0 bg-[#141414]/90 z-[100] flex items-center justify-center p-0 md:p-4 backdrop-blur-sm"
            onClick={() => setSelectedImage(null)}
          >
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-lg w-full bg-white rounded-t-[2rem] md:rounded-3xl overflow-hidden shadow-2xl mt-auto md:mt-0"
              onClick={e => e.stopPropagation()}
            >
              <img src={selectedImage} alt="Full size" className="w-full h-auto max-h-[85vh] object-contain" />
              <button 
                onClick={() => setSelectedImage(null)}
                className="absolute top-4 right-4 p-2 bg-black/40 hover:bg-black/60 text-white rounded-full backdrop-blur-md transition-colors"
              >
                <XIcon size={20} />
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <MultiLocationLookupModal
        isOpen={!!selectedMedForLookup}
        onClose={() => setSelectedMedForLookup(null)}
        medication={selectedMedForLookup}
        allMedications={allMedications || []}
        onEditOption={selectedMedForLookup ? () => startEdit(selectedMedForLookup) : undefined}
        onLinksOption={selectedMedForLookup && selectedMedForLookup.to ? () => setSelectedMedForLinks(selectedMedForLookup) : undefined}
      />
      <BrandGenericReportModal
        isOpen={showBrandGenericReport}
        onClose={() => setShowBrandGenericReport(false)}
        medications={medications}
        lastUpdate={lastUpdate}
        selectedLocation={selectedLocation}
      />
      <OracleQohModal
        isOpen={showOracleQoh}
        onClose={() => setShowOracleQoh(false)}
        currentLocation={selectedLocation}
        allMedications={allMedications}
        onSuccess={() => {
          refresh(true);
          if (refreshAll) {
            refreshAll(true).catch(err => console.warn("Background refreshAll error:", err));
          }
        }}
      />
    </div>
  );
}
