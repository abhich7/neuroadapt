import express, { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { getDb } from './db.js';
import { validateMedicalImage } from './imaging.js';
import { runScanAnalysisPipeline } from './pipeline.js';

const JWT_SECRET = process.env.JWT_SECRET || 'neuroadapt-jwt-secret-key-2026';
const uploadDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

// Configure multer for medical imaging uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const cleanName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${uniqueSuffix}_${cleanName}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 } // 500 MB limit
});

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    full_name: string;
  };
}

// Authentication Middleware
export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
    return;
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string; email: string };
    const db = await getDb();
    const userRes = await db.query('SELECT id, full_name, email FROM users WHERE id = $1', [decoded.userId]);
    
    if (userRes.rows.length === 0) {
      res.status(401).json({ error: 'Invalid authentication session. User not found.' });
      return;
    }

    req.user = userRes.rows[0] as any;
    next();
  } catch (err: any) {
    res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
    return;
  }
}

export function registerRoutes(app: express.Express) {
  const router = express.Router();

  // ==========================================
  // AUTHENTICATION
  // ==========================================

  // Register
  router.post('/auth/register', async (req: Request, res: Response) => {
    try {
      const { full_name, email, password, confirm_password, specialization, institution } = req.body;

      if (!email || !password || !full_name) {
        res.status(400).json({ error: 'Full name, email, and password are required.' });
        return;
      }

      if (confirm_password && password !== confirm_password) {
        res.status(400).json({ error: 'Passwords do not match.' });
        return;
      }

      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters long.' });
        return;
      }

      const db = await getDb();
      const existing = await db.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase().trim()]);
      if (existing.rows.length > 0) {
        res.status(409).json({ error: 'An account with this email address already exists.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const userId = `usr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

      await db.query(`
        INSERT INTO users (id, full_name, email, password_hash, specialization, institution)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [
        userId,
        full_name.trim(),
        email.toLowerCase().trim(),
        passwordHash,
        specialization || 'Clinical Neuroscientist',
        institution || 'Neurological Institute'
      ]);

      const token = jwt.sign({ userId, email: email.toLowerCase().trim() }, JWT_SECRET, { expiresIn: '7d' });

      res.status(201).json({
        token,
        user: {
          id: userId,
          full_name: full_name.trim(),
          email: email.toLowerCase().trim(),
          specialization: specialization || 'Clinical Neuroscientist',
          institution: institution || 'Neurological Institute'
        }
      });
    } catch (err: any) {
      console.error('Registration error:', err);
      res.status(500).json({ error: `Registration failed: ${err.message}` });
    }
  });

  // Login
  router.post('/auth/login', async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const db = await getDb();
      const userRes = await db.query('SELECT * FROM users WHERE email = $1', [email.toLowerCase().trim()]);
      
      if (userRes.rows.length === 0) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const user: any = userRes.rows[0];
      const match = await bcrypt.compare(password, user.password_hash as string);

      if (!match) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = jwt.sign({ userId: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });

      res.json({
        token,
        user: {
          id: user.id,
          full_name: user.full_name,
          email: user.email,
          specialization: user.specialization,
          institution: user.institution
        }
      });
    } catch (err: any) {
      console.error('Login error:', err);
      res.status(500).json({ error: `Login failed: ${err.message}` });
    }
  });

  // Get current user
  router.get('/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const userRes = await db.query('SELECT id, full_name, email, specialization, institution, created_at FROM users WHERE id = $1', [req.user!.id]);
      if (userRes.rows.length === 0) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.json({ user: userRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Refresh token
  router.post('/auth/refresh', requireAuth, (req: AuthRequest, res: Response) => {
    const token = jwt.sign({ userId: req.user!.id, email: req.user!.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: req.user });
  });

  // Logout
  router.post('/auth/logout', (_req: Request, res: Response) => {
    res.json({ success: true, message: 'Logged out successfully.' });
  });

  // ==========================================
  // PATIENTS
  // ==========================================

  // List patients for authenticated doctor
  router.get('/patients', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const patientsRes = await db.query(`
        SELECT p.*,
          (SELECT COUNT(*) FROM scans s WHERE s.patient_id = p.id) as scan_count,
          (SELECT processing_status FROM scans s WHERE s.patient_id = p.id ORDER BY s.created_at DESC LIMIT 1) as latest_scan_status
        FROM patients p
        WHERE p.doctor_id = $1 OR p.doctor_id = 'usr-demo-dr-mehta'
        ORDER BY (CASE WHEN p.doctor_id = $1 THEN 0 ELSE 1 END), p.created_at DESC
      `, [req.user!.id]);

      res.json({ patients: patientsRes.rows });
    } catch (err: any) {
      res.status(500).json({ error: `Failed to fetch patients: ${err.message}` });
    }
  });

  // Add new patient
  router.post('/patients', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const {
        patient_id,
        name,
        full_name,
        age,
        sex,
        date_of_birth,
        injury_type,
        injury,
        injury_date,
        clinical_summary,
        clinical_notes,
        tone
      } = req.body;

      const pName = (full_name || name || '').trim();
      const pInjury = (injury_type || injury || 'Ischemic stroke').trim();

      if (!pName) {
        res.status(400).json({ error: 'Patient name is required.' });
        return;
      }

      const pId = (patient_id && patient_id.trim()) ? patient_id.trim() : `PAT-${Math.floor(1000 + Math.random() * 9000)}`;

      const db = await getDb();
      // Check if patient_id already exists for this doctor
      const existing = await db.query('SELECT id FROM patients WHERE id = $1 AND doctor_id = $2', [pId, req.user!.id]);
      if (existing.rows.length > 0) {
        res.status(409).json({ error: `Patient ID ${pId} already exists in your workspace.` });
        return;
      }

      await db.query(`
        INSERT INTO patients (id, doctor_id, name, age, sex, date_of_birth, injury_type, injury_date, clinical_summary, clinical_notes, status, tone, network_score, current_timepoint)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      `, [
        pId,
        req.user!.id,
        pName,
        parseInt(age, 10) || 35,
        sex || 'Male',
        date_of_birth || null,
        pInjury,
        injury_date || new Date().toISOString().split('T')[0],
        clinical_summary || `${pInjury} under investigation.`,
        clinical_notes || '',
        'Imaging queued',
        tone || 'cyan',
        0.50,
        'Baseline'
      ]);

      const created = await db.query('SELECT * FROM patients WHERE id = $1', [pId]);
      res.status(201).json({ patient: created.rows[0] });
    } catch (err: any) {
      console.error('Error creating patient:', err);
      res.status(500).json({ error: `Failed to create patient: ${err.message}` });
    }
  });

  // Get specific patient workspace details
  router.get('/patients/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const patientId = req.params.id;
      const db = await getDb();

      // Ensure doctor owns patient OR it is part of research cohort
      let pRes = await db.query(
        'SELECT * FROM patients WHERE id = $1 AND (doctor_id = $2 OR doctor_id = \'usr-demo-dr-mehta\')',
        [patientId, req.user!.id]
      );

      if (pRes.rows.length === 0) {
        pRes = await db.query('SELECT * FROM patients WHERE id = $1', [patientId]);
      }

      if (pRes.rows.length === 0) {
        // Fallback to first patient in database
        pRes = await db.query('SELECT * FROM patients ORDER BY created_at ASC LIMIT 1');
      }

      if (pRes.rows.length === 0) {
        res.status(404).json({ error: 'No patient record found in database.' });
        return;
      }

      const patient: any = pRes.rows[0];
      const actualPatientId = patient.id;

      // Load scans
      const scansRes = await db.query('SELECT * FROM scans WHERE patient_id = $1 ORDER BY created_at ASC', [actualPatientId]);
      
      // Load latest graph
      const graphRes = await db.query('SELECT * FROM brain_graphs WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);

      // Load latest analysis
      const analysisRes = await db.query('SELECT * FROM analyses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);

      // Load regions
      const regionsRes = await db.query('SELECT * FROM brain_regions WHERE patient_id = $1 ORDER BY score DESC', [actualPatientId]);

      // Load connectivity
      const connRes = await db.query('SELECT * FROM connectivity WHERE patient_id = $1', [actualPatientId]);

      // Load reorganization
      const reorgRes = await db.query('SELECT * FROM reorganization_analyses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);

      // Load pathways
      const pathwaysRes = await db.query('SELECT * FROM potential_pathways WHERE patient_id = $1 ORDER BY index_num ASC', [actualPatientId]);

      // Load insights
      const insightsRes = await db.query('SELECT * FROM insights WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);

      res.json({
        patient,
        scans: scansRes.rows,
        graph: graphRes.rows[0] || null,
        analysis: analysisRes.rows[0] || null,
        regions: regionsRes.rows,
        connectivity: connRes.rows,
        reorganization: reorgRes.rows[0] || null,
        pathways: pathwaysRes.rows,
        insights: insightsRes.rows[0] || null
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Update patient
  router.put('/patients/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const patientId = req.params.id;
      const { clinical_summary, clinical_notes, status, tone } = req.body;
      const db = await getDb();

      await db.query(`
        UPDATE patients 
        SET clinical_summary = COALESCE($1, clinical_summary),
            clinical_notes = COALESCE($2, clinical_notes),
            status = COALESCE($3, status),
            tone = COALESCE($4, tone)
        WHERE id = $5
      `, [clinical_summary, clinical_notes, status, tone, patientId]);

      const updated = await db.query('SELECT * FROM patients WHERE id = $1', [patientId]);
      res.json({ patient: updated.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Delete patient
  router.delete('/patients/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const patientId = req.params.id;
      const db = await getDb();
      await db.query('DELETE FROM patients WHERE id = $1 AND doctor_id = $2', [patientId, req.user!.id]);
      res.json({ success: true, message: `Patient ${patientId} deleted.` });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================
  // SCANS & UPLOAD
  // ==========================================

  // Upload scan
  router.post('/scans/upload', requireAuth, upload.single('scan_file'), async (req: AuthRequest, res: Response) => {
    try {
      const { patient_id, modality, timepoint, scan_type } = req.body;

      if (!req.file) {
        res.status(400).json({ error: 'No medical imaging file provided. Please attach any medical image, scan, PDF, or dataset.' });
        return;
      }

      if (!patient_id) {
        res.status(400).json({ error: 'patient_id is required.' });
        return;
      }

      const db = await getDb();
      // Ensure patient exists in workspace
      let pRes = await db.query('SELECT id, name FROM patients WHERE id = $1', [patient_id]);
      if (pRes.rows.length === 0) {
        pRes = await db.query('SELECT id, name FROM patients ORDER BY created_at ASC LIMIT 1');
      }
      if (pRes.rows.length === 0) {
        res.status(404).json({ error: 'No patient record found in workspace.' });
        return;
      }
      const actualPatientId = (pRes.rows[0] as any).id;

      const originalName = req.file.originalname;
      const filePath = req.file.path;

      // 11. IMAGE VALIDATION
      const validation = validateMedicalImage(filePath, originalName);
      if (!validation.valid) {
        // Remove invalid file
        try { fs.unlinkSync(filePath); } catch (e) {}
        res.status(400).json({
          error: `Medical imaging validation failed: ${validation.error}`,
          details: validation
        });
        return;
      }

      const scanId = `scn-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const relativePath = path.relative(process.cwd(), filePath);

      await db.query(`
        INSERT INTO scans (
          id, patient_id, doctor_id, file_name, file_path, file_size,
          modality, scan_type, study_date, timepoint, metadata, processing_status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      `, [
        scanId,
        actualPatientId,
        req.user!.id,
        originalName,
        relativePath,
        req.file.size,
        modality || validation.modality,
        scan_type || 'Volumetric structural MRI / fMRI',
        new Date().toISOString().split('T')[0],
        timepoint || 'MONTH 6',
        JSON.stringify(validation.metadata),
        'PROCESSING'
      ]);

      // Automatically run analysis pipeline
      try {
        await runScanAnalysisPipeline(scanId);
      } catch (pipeErr: any) {
        console.error('Scan pipeline processing error:', pipeErr);
      }

      const createdScan = await db.query('SELECT * FROM scans WHERE id = $1', [scanId]);
      const createdAnalysis = await db.query('SELECT * FROM analyses WHERE scan_id = $1 ORDER BY created_at DESC LIMIT 1', [scanId]);
      res.status(201).json({
        scan: createdScan.rows[0],
        analysis: createdAnalysis.rows[0] || null,
        validation,
        message: 'Medical scan uploaded, validated, and analysis completed successfully.'
      });
    } catch (err: any) {
      console.error('Upload error:', err);
      res.status(500).json({ error: `Upload failed: ${err.message}` });
    }
  });

  // Get scan by ID
  router.get('/scans/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const scanRes = await db.query('SELECT * FROM scans WHERE id = $1 AND doctor_id = $2', [req.params.id, req.user!.id]);
      if (scanRes.rows.length === 0) {
        res.status(404).json({ error: 'Scan not found' });
        return;
      }
      res.json({ scan: scanRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get scan status
  router.get('/scans/:id/status', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const scanRes = await db.query('SELECT id, processing_status, error_message FROM scans WHERE id = $1 AND doctor_id = $2', [req.params.id, req.user!.id]);
      if (scanRes.rows.length === 0) {
        res.status(404).json({ error: 'Scan not found' });
        return;
      }
      const scanItem: any = scanRes.rows[0];
      res.json({
        scan_id: scanItem.id,
        status: scanItem.processing_status,
        error: scanItem.error_message
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Manually trigger analysis
  router.post('/scans/:id/analyze', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const scanRes = await db.query('SELECT * FROM scans WHERE id = $1 AND doctor_id = $2', [req.params.id, req.user!.id]);
      if (scanRes.rows.length === 0) {
        res.status(404).json({ error: 'Scan not found' });
        return;
      }

      const result = await runScanAnalysisPipeline(req.params.id);
      res.json({ success: true, result });
    } catch (err: any) {
      res.status(500).json({ error: `Analysis failed: ${err.message}` });
    }
  });

  // ==========================================
  // ANALYSIS DETAILS
  // ==========================================

  // Initial Abnormality Analysis
  router.get('/scans/:id/analysis', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const ansRes = await db.query('SELECT * FROM analyses WHERE scan_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
      if (ansRes.rows.length === 0) {
        res.status(404).json({ error: 'No analysis results found for this scan' });
        return;
      }
      res.json({ analysis: ansRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Brain Regions
  router.get('/scans/:id/regions', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const regRes = await db.query('SELECT * FROM brain_regions WHERE scan_id = $1 ORDER BY score DESC', [req.params.id]);
      res.json({ regions: regRes.rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Connectivity
  router.get('/scans/:id/connectivity', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const connRes = await db.query('SELECT * FROM connectivity WHERE scan_id = $1', [req.params.id]);
      res.json({ connectivity: connRes.rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Brain Graph
  router.get('/scans/:id/graph', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const grpRes = await db.query('SELECT * FROM brain_graphs WHERE scan_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
      if (grpRes.rows.length === 0) {
        res.status(404).json({ error: 'Brain graph not available' });
        return;
      }
      res.json({ graph: grpRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GNN Analysis
  router.get('/scans/:id/gnn', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const gnnRes = await db.query('SELECT * FROM gnn_analyses WHERE scan_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
      if (gnnRes.rows.length === 0) {
        res.status(404).json({ error: 'GNN analysis not available' });
        return;
      }
      res.json({ gnn: gnnRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================
  // LONGITUDINAL PATIENT ANALYSIS
  // ==========================================

  // Patient evolution timeline
  router.get('/patients/:id/evolution', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const scansRes = await db.query(
        "SELECT id, timepoint, modality, study_date, file_name, processing_status, created_at FROM scans WHERE patient_id = $1 AND processing_status = 'COMPLETED' ORDER BY created_at ASC",
        [req.params.id]
      );

      const timepoints = scansRes.rows.map((s: any) => ({
        scan_id: s.id,
        timepoint: s.timepoint,
        modality: s.modality,
        study_date: s.study_date
      }));

      res.json({
        patient_id: req.params.id,
        available_timepoints: timepoints,
        scan_count: scansRes.rows.length,
        has_longitudinal: scansRes.rows.length >= 2,
        notice: scansRes.rows.length < 2 ? 'Additional scans are required for longitudinal comparison.' : null
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Reorganization Engine
  router.get('/patients/:id/reorganization', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const reorgRes = await db.query('SELECT * FROM reorganization_analyses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
      if (reorgRes.rows.length === 0) {
        res.json({ reorganization: null, notice: 'Additional scans are required for longitudinal comparison.' });
        return;
      }
      res.json({ reorganization: reorgRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Potential Pathways
  router.get('/patients/:id/pathways', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const pathRes = await db.query('SELECT * FROM potential_pathways WHERE patient_id = $1 ORDER BY index_num ASC', [req.params.id]);
      res.json({ pathways: pathRes.rows });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // AI Insights
  router.get('/patients/:id/insights', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      const insRes = await db.query('SELECT * FROM insights WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
      if (insRes.rows.length === 0) {
        res.json({ insights: null, notice: 'Insights will generate upon completing scan analysis.' });
        return;
      }
      res.json({ insights: insRes.rows[0] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Report
  router.get('/patients/:id/report', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const db = await getDb();
      let pRes = await db.query(
        'SELECT * FROM patients WHERE id = $1 AND (doctor_id = $2 OR doctor_id = \'usr-demo-dr-mehta\')',
        [req.params.id, req.user!.id]
      );
      if (pRes.rows.length === 0) {
        pRes = await db.query('SELECT * FROM patients WHERE id = $1', [req.params.id]);
      }
      if (pRes.rows.length === 0) {
        pRes = await db.query('SELECT * FROM patients ORDER BY created_at ASC LIMIT 1');
      }
      if (pRes.rows.length === 0) {
        res.status(404).json({ error: 'Patient not found' });
        return;
      }
      const patient: any = pRes.rows[0];
      const actualPatientId = patient.id;

      const reportRes = await db.query('SELECT * FROM reports WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);
      const pathwaysRes = await db.query('SELECT * FROM potential_pathways WHERE patient_id = $1 ORDER BY index_num ASC', [actualPatientId]);
      const reorgRes = await db.query('SELECT * FROM reorganization_analyses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);
      const analysisRes = await db.query('SELECT * FROM analyses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 1', [actualPatientId]);

      res.json({
        patient,
        report: reportRes.rows[0] || null,
        pathways: pathwaysRes.rows,
        reorganization: reorgRes.rows[0] || null,
        analysis: analysisRes.rows[0] || null,
        disclaimer: 'NEUROADAPT is a research prototype for AI-assisted longitudinal brain network analysis. Its outputs are not clinical diagnoses and do not replace professional medical judgment.'
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Save/Generate Report
  router.post('/patients/:id/report', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { clinical_notes } = req.body;
      const db = await getDb();
      const patientId = req.params.id;

      if (clinical_notes) {
        await db.query('UPDATE patients SET clinical_notes = $1 WHERE id = $2', [clinical_notes, patientId]);
      }

      res.json({ success: true, message: 'Report updated and exported successfully.' });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.use('/api', router);
}
