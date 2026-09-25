export interface User {
  id: string;
  full_name: string;
  email: string;
  specialization: string;
  institution: string;
}

export interface Patient {
  id: string;
  patient_id?: string;
  doctor_id: string;
  name: string;
  age: number;
  sex: string;
  date_of_birth?: string;
  injury_type: string;
  injury_date?: string;
  clinical_summary?: string;
  clinical_notes?: string;
  status: string;
  tone: string;
  network_score: number | string;
  current_timepoint: string;
  created_at: string;
  scan_count?: number;
}

export interface Scan {
  id: string;
  patient_id: string;
  doctor_id: string;
  file_name: string;
  file_path: string;
  file_size: number;
  modality: string;
  scan_type: string;
  study_date: string;
  timepoint: string;
  metadata: Record<string, any>;
  processing_status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  error_message?: string;
  created_at: string;
}

export interface BrainRegion {
  id: string;
  scan_id: string;
  patient_id: string;
  name: string;
  system: string;
  state: 'emerging' | 'strengthened' | 'reduced' | 'preserved';
  score: number;
  details?: string;
}

export interface ConnectivityItem {
  id: string;
  scan_id: string;
  patient_id: string;
  source_region: string;
  target_region: string;
  strength: number;
  delta_change: number;
  state: string;
}

export interface BrainGraphData {
  id: string;
  scan_id: string;
  patient_id: string;
  timepoint: string;
  nodes: Array<{ id: string; label: string; x: number; y: number; color: string; status: string; importance: number }>;
  edges: Array<{ source: number; target: number; strength: number; status: string; color: string }>;
  node_centrality: number;
  community_shift: string;
}

export interface GnnAnalysis {
  id: string;
  scan_id: string;
  patient_id: string;
  input_nodes_count: number;
  message_passing_layers: number;
  candidate_pathways_count: number;
  emergent_signal_description: string;
  confidence: number;
  features: Record<string, any>;
}

export interface ReorganizationAnalysis {
  id: string;
  patient_id: string;
  base_timepoint: string;
  target_timepoint: string;
  observed_loss: string;
  observed_loss_metric: string;
  inferred_shift: string;
  inferred_shift_metric: string;
  potential_pathway: string;
  potential_pathway_detail: string;
  strengthened_edges: string[];
  reduced_edges: string[];
  emerging_edges: string[];
  stable_edges: string[];
}

export interface PathwayItem {
  id: string;
  patient_id: string;
  scan_id?: string;
  index_num: string;
  name: string;
  label: string;
  score: number | string;
  tone: string;
  pathway_nodes: string[];
  supporting_features?: string;
}

export interface InsightData {
  id: string;
  patient_id: string;
  quote: string;
  summary: string;
  what_changed: string;
  what_emerged: string;
  what_requires_review: string;
}

export interface ReportData {
  id: string;
  patient_id: string;
  title: string;
  subtitle: string;
  primary_signal_title: string;
  primary_signal_text: string;
  candidate_count: number;
  clinical_notes?: string;
  content: Record<string, any>;
}

const TOKEN_KEY = 'neuroadapt_auth_token';

function getHeaders(isJson = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (isJson) headers['Content-Type'] = 'application/json';
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

export const api = {
  getToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },

  setToken(token: string) {
    localStorage.setItem(TOKEN_KEY, token);
  },

  clearToken() {
    localStorage.removeItem(TOKEN_KEY);
  },

  // Auth
  async register(data: { full_name: string; email: string; password: string; confirm_password?: string; specialization?: string; institution?: string }) {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Registration failed');
    if (json.token) this.setToken(json.token);
    return json;
  },

  async login(email: string, password: string) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Login failed');
    if (json.token) this.setToken(json.token);
    return json;
  },

  async getMe(): Promise<{ user: User }> {
    const res = await fetch('/api/auth/me', {
      headers: getHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to authenticate');
    return json;
  },

  async logout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST', headers: getHeaders() });
    } finally {
      this.clearToken();
    }
  },

  // Patients
  async getPatients(): Promise<{ patients: Patient[] }> {
    const res = await fetch('/api/patients', { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load patients');
    return json;
  },

  async createPatient(patientData: Partial<Patient>): Promise<{ patient: Patient }> {
    const res = await fetch('/api/patients', {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(patientData)
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to create patient');
    return json;
  },

  async getPatientWorkspace(patientId: string): Promise<{
    patient: Patient;
    scans: Scan[];
    graph: BrainGraphData | null;
    analysis: any;
    regions: BrainRegion[];
    connectivity: ConnectivityItem[];
    reorganization: ReorganizationAnalysis | null;
    pathways: PathwayItem[];
    insights: InsightData | null;
  }> {
    const res = await fetch(`/api/patients/${patientId}`, { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load patient workspace');
    return json;
  },

  // Scans
  async uploadScan(formData: FormData): Promise<{ scan: Scan; message: string; analysis?: any; validation?: any }> {
    const token = localStorage.getItem(TOKEN_KEY);
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch('/api/scans/upload', {
      method: 'POST',
      headers,
      body: formData
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Scan upload failed');
    return json;
  },

  async analyzeScan(scanId: string) {
    const res = await fetch(`/api/scans/${scanId}/analyze`, {
      method: 'POST',
      headers: getHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Analysis failed');
    return json;
  },

  // Longitudinal & evolution
  async getEvolution(patientId: string) {
    const res = await fetch(`/api/patients/${patientId}/evolution`, { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load evolution');
    return json;
  },

  async getReorganization(patientId: string): Promise<{ reorganization: ReorganizationAnalysis | null; notice?: string }> {
    const res = await fetch(`/api/patients/${patientId}/reorganization`, { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load reorganization');
    return json;
  },

  async getPathways(patientId: string): Promise<{ pathways: PathwayItem[] }> {
    const res = await fetch(`/api/patients/${patientId}/pathways`, { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load pathways');
    return json;
  },

  async getInsights(patientId: string): Promise<{ insights: InsightData | null }> {
    const res = await fetch(`/api/patients/${patientId}/insights`, { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load insights');
    return json;
  },

  async getReport(patientId: string): Promise<{
    patient: Patient;
    report: ReportData | null;
    pathways: PathwayItem[];
    reorganization: ReorganizationAnalysis | null;
    analysis: any;
    disclaimer: string;
  }> {
    const res = await fetch(`/api/patients/${patientId}/report`, { headers: getHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load report');
    return json;
  },

  async saveReport(patientId: string, clinical_notes: string) {
    const res = await fetch(`/api/patients/${patientId}/report`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ clinical_notes })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to save report');
    return json;
  }
};
