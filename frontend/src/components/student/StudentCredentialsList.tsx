'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { format } from 'date-fns';
import {
    AlertCircle,
    Award,
    Building2,
    Calendar,
    Download,
    ExternalLink,
    GraduationCap,
    QrCode,
    RefreshCw,
    Search,
    Share2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import QRCodeModal from './QRCodeModal';
import { getIPFSUrl } from '@/lib/ipfs';
import { buildStandardsExportDocument, downloadJsonFile } from '@/lib/standardsExport';
import { copyTextToClipboard } from '@/lib/clipboard';
import { debugLog, captureException } from '@/lib/debug';
import { supabase } from '@/lib/supabase';
import { supabaseMutationErrorMessage } from '@/lib/supabaseMutationResult';

interface Credential {
    id: string;
    token_id: string;
    ipfs_hash: string;
    blockchain_hash: string;
    metadata: {
        name: string;
        description: string;
        credentialData: {
            studentName: string;
            studentWallet: string;
            degree: string;
            major?: string;
            gpa?: string;
            issueDate: string;
            institutionName: string;
            credentialType: string;
        };
    };
    metadata_schema_version?: number | null;
    hash_algorithm?: string | null;
    issued_at: string;
    revoked: boolean;
    institution?: { name: string } | null;
}

interface StudentCredentialsListProps {
    studentId: string;
    studentWallet?: string;
}

const PAGE_SIZE = 20;

export default function StudentCredentialsList({
    studentId,
    studentWallet,
}: StudentCredentialsListProps) {
    const router       = useRouter();
    const pathname     = usePathname();
    const searchParams = useSearchParams();

    const page     = Math.max(1, parseInt(searchParams.get('page')   ?? '1'));
    const search   = searchParams.get('search')   ?? '';
    const status   = searchParams.get('status')   ?? 'all';
    const dateFrom = searchParams.get('dateFrom') ?? '';
    const dateTo   = searchParams.get('dateTo')   ?? '';

    const [credentials, setCredentials] = useState<Credential[]>([]);
    const [total, setTotal]             = useState(0);
    const [totalPages, setTotalPages]   = useState(0);
    const [loading, setLoading]         = useState(true);
    const [error, setError]             = useState<string | null>(null);

    const updateParams = useCallback((updates: Record<string, string>) => {
        const params = new URLSearchParams(searchParams.toString());
        Object.entries(updates).forEach(([k, v]) => {
            if (v) params.set(k, v);
            else params.delete(k);
        });
        if (!('page' in updates)) params.set('page', '1');
        router.replace(`${pathname}?${params.toString()}`);
    }, [searchParams, router, pathname]);

    const loadCredentials = useCallback(async () => {
        setLoading(true);
        setError(null);

        try {
            if (!studentId) {
                setCredentials([]);
                return;
            }

