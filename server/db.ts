import { PGlite } from '@electric-sql/pglite';
import path from 'path';
import fs from 'fs';
import bcrypt from 'bcryptjs';

const dbPath = path.resolve(process.cwd(), 'data/postgres');
fs.mkdirSync(dbPath, { recursive: true });

let dbInstance: PGlite | null = null;

export async function getDb(): Promise<PGlite> {
  if (dbInstance) return dbInstance;
  dbInstance = new PGlite(dbPath);
  await initSchema(dbInstance);
  return dbInstance;
}

async function initSchema(db: PGlite) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      specialization TEXT DEFAULT 'Clinical Neuroscientist',
      institution TEXT DEFAULT 'Neural Systems Lab',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      doctor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      age INTEGER NOT NULL,
      sex TEXT NOT NULL DEFAULT 'Other',
      date_of_birth TEXT,
      injury_type TEXT NOT NULL,
      injury_date TEXT,
      clinical_summary TEXT,
      clinical_notes TEXT,
      status TEXT DEFAULT 'Imaging queued',
      tone TEXT DEFAULT 'cyan',
      network_score NUMERIC DEFAULT 0.82,
      current_timepoint TEXT DEFAULT 'Month 6',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_size BIGINT NOT NULL,
      modality TEXT NOT NULL,
      scan_type TEXT NOT NULL,
      study_date TEXT,
      timepoint TEXT NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}',
      processing_status TEXT DEFAULT 'QUEUED',
      error_message TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS analyses (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      analysis_type TEXT DEFAULT 'prototype',
      status TEXT DEFAULT 'completed',
      finding TEXT NOT NULL,
      affected_hemisphere TEXT NOT NULL,
      affected_regions JSONB NOT NULL DEFAULT '[]',
      confidence NUMERIC NOT NULL,
      metrics JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS brain_regions (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      system TEXT NOT NULL,
      state TEXT NOT NULL,
      score NUMERIC NOT NULL,
      volume_mm3 NUMERIC,
      asymmetry_index NUMERIC,
      details TEXT
    );

    CREATE TABLE IF NOT EXISTS connectivity (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      source_region TEXT NOT NULL,
      target_region TEXT NOT NULL,
      strength NUMERIC NOT NULL,
      delta_change NUMERIC,
      state TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brain_graphs (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      timepoint TEXT NOT NULL,
      nodes JSONB NOT NULL,
      edges JSONB NOT NULL,
      node_centrality NUMERIC DEFAULT 0.74,
      community_shift TEXT DEFAULT '+2.1σ',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS gnn_analyses (
      id TEXT PRIMARY KEY,
      scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      input_nodes_count INTEGER NOT NULL DEFAULT 42,
      message_passing_layers INTEGER NOT NULL DEFAULT 3,
      candidate_pathways_count INTEGER NOT NULL DEFAULT 3,
      emergent_signal_description TEXT NOT NULL,
      confidence NUMERIC NOT NULL DEFAULT 0.82,
      features JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS reorganization_analyses (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      base_timepoint TEXT NOT NULL,
      target_timepoint TEXT NOT NULL,
      observed_loss TEXT NOT NULL,
      observed_loss_metric TEXT NOT NULL,
      inferred_shift TEXT NOT NULL,
      inferred_shift_metric TEXT NOT NULL,
      potential_pathway TEXT NOT NULL,
      potential_pathway_detail TEXT NOT NULL,
      strengthened_edges JSONB NOT NULL DEFAULT '[]',
      reduced_edges JSONB NOT NULL DEFAULT '[]',
      emerging_edges JSONB NOT NULL DEFAULT '[]',
      stable_edges JSONB NOT NULL DEFAULT '[]',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS potential_pathways (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      scan_id TEXT REFERENCES scans(id) ON DELETE CASCADE,
      index_num TEXT NOT NULL,
      name TEXT NOT NULL,
      label TEXT NOT NULL,
      score NUMERIC NOT NULL,
      tone TEXT NOT NULL,
      pathway_nodes JSONB NOT NULL DEFAULT '[]',
      pathway_edges JSONB NOT NULL DEFAULT '[]',
      supporting_features TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS insights (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      quote TEXT NOT NULL,
      summary TEXT NOT NULL,
      what_changed TEXT NOT NULL,
      what_emerged TEXT NOT NULL,
      what_requires_review TEXT NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      primary_signal_title TEXT NOT NULL,
      primary_signal_text TEXT NOT NULL,
      candidate_count INTEGER NOT NULL DEFAULT 3,
      clinical_notes TEXT,
      content JSONB NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Seed default demo user if not exists
  const demoEmail = 'demo.neurologist@neuroadapt.lab';
  const existingUser = await db.query('SELECT id FROM users WHERE email = $1', [demoEmail]);
  let demoUserId = 'usr-demo-dr-mehta';

  if (existingUser.rows.length === 0) {
    const passwordHash = await bcrypt.hash('prototype', 10);
    await db.query(`
      INSERT INTO users (id, full_name, email, password_hash, specialization, institution)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [demoUserId, 'Dr. Ananya Mehta', demoEmail, passwordHash, 'Cognitive & Motor Neurorehabilitation', 'NeuroAdapt Research Consortium']);
  } else {
    demoUserId = (existingUser.rows[0] as any).id as string;
  }

  // Seed default patients if not exist
  const existingPatients = await db.query('SELECT id FROM patients WHERE doctor_id = $1', [demoUserId]);
  if (existingPatients.rows.length === 0) {
    await db.query(`
      INSERT INTO patients (id, doctor_id, name, age, sex, date_of_birth, injury_type, injury_date, clinical_summary, clinical_notes, status, tone, network_score, current_timepoint)
      VALUES 
      ('PAT-0248', $1, 'Arjun Rao', 34, 'Male', '1992-04-14', 'Ischemic stroke', '2026-03-10', 'Left MCA distribution ischemic stroke affecting primary motor tract with right upper extremity hemiparesis. Following six-month functional recovery protocol.', 'Significant contralateral premotor compensatory activation observed. Motor dexterity recovering.', 'Analysis complete', 'cyan', 0.82, 'Month 6'),
      ('PAT-0194', $1, 'Maya Chen', 41, 'Female', '1985-08-22', 'Traumatic injury', '2025-09-15', 'Diffuse fronto-temporal contusion secondary to high-speed deceleration trauma. Memory and motor planning deficits.', 'Subcortical thalamic relays showing slow restitution.', 'Review required', 'violet', 0.68, 'Month 12'),
      ('PAT-0317', $1, 'Elena Morris', 29, 'Female', '1997-11-03', 'Focal epilepsy', '2026-01-05', 'Drug-resistant focal motor seizures with structural cortical dysplasia suspicion in left precentral gyrus.', 'Baseline structural MRI and resting-state connectivity mapped.', 'Imaging queued', 'amber', 0.54, 'Baseline')
    `, [demoUserId]);

    // Seed baseline and month 6 scans & analyses for Arjun Rao (PAT-0248)
    const scanBaselineId = 'scn-0248-base';
    const scanM6Id = 'scn-0248-m6';

    await db.query(`
      INSERT INTO scans (id, patient_id, doctor_id, file_name, file_path, file_size, modality, scan_type, study_date, timepoint, metadata, processing_status)
      VALUES
      ($1, 'PAT-0248', $3, 'PAT-0248_M0_baseline_t1.nii', 'uploads/PAT-0248_M0_baseline_t1.nii', 28416000, 'MRI', 'T1-weighted MPRAGE 3D', '2026-03-12', 'BASELINE', '{"dimensions": [256, 256, 176], "voxel_size": [1.0, 1.0, 1.0], "asymmetry_index": 0.38}', 'COMPLETED'),
      ($2, 'PAT-0248', $3, 'PAT-0248_M6_resting_state.nii', 'uploads/PAT-0248_M6_resting_state.nii', 51200000, 'fMRI', 'Resting-State BOLD 4D', '2026-09-18', 'MONTH 6', '{"dimensions": [64, 64, 36, 200], "voxel_size": [3.0, 3.0, 3.5], "asymmetry_index": 0.16}', 'COMPLETED')
    `, [scanBaselineId, scanM6Id, demoUserId]);

    // Initial Abnormality Analysis
    await db.query(`
      INSERT INTO analyses (id, scan_id, patient_id, analysis_type, status, finding, affected_hemisphere, affected_regions, confidence, metrics)
      VALUES
      ('ans-0248-m6', $1, 'PAT-0248', 'prototype', 'completed', 
       'Focal left motor cortex / corticospinal disruption with contralateral right premotor and supplementary motor functional compensation.',
       'left',
       '["Left corticospinal tract", "Primary motor cortex (M1)", "Supplementary motor area (SMA)", "Right premotor cortex"]',
       0.82,
       '{"network_integrity": 0.824, "emerging_pathways": 3, "hemispheric_asymmetry": 0.16, "voxel_variance": 0.042}')
    `, [scanM6Id]);

    // Brain Regions
    const regions = [
      ['Right premotor cortex', 'motor', 'emerging', 0.84, 'Right hemisphere compensatory motor recruitment'],
      ['Supplementary motor area', 'motor', 'strengthened', 0.76, 'Bilateral SMA synchronization carrying distributed motor signals'],
      ['Left corticospinal tract', 'tract', 'reduced', 0.32, 'Focal post-infarct white matter disruption along the descending tract'],
      ['Right parietal association', 'association', 'preserved', 0.68, 'Intact spatial-sensory integration network'],
      ['Cerebellar vermis', 'cerebellar', 'emerging', 0.61, 'Cerebello-thalamic feedback loops demonstrating active rerouting'],
      ['Primary motor cortex (M1)', 'motor', 'reduced', 0.41, 'Residual focal disruption in hand-knob region'],
      ['Bilateral thalamus', 'subcortical', 'preserved', 0.79, 'Relay circuitry maintaining stable sensory gating']
    ];

    for (let i = 0; i < regions.length; i++) {
      const [name, sys, st, sc, det] = regions[i];
      await db.query(`
        INSERT INTO brain_regions (id, scan_id, patient_id, name, system, state, score, details)
        VALUES ($1, $2, 'PAT-0248', $3, $4, $5, $6, $7)
      `, [`reg-0248-${i}`, scanM6Id, name, sys, st, sc, det]);
    }

    // Connectivity
    const connections = [
      ['Right premotor cortex', 'Supplementary motor area', 0.88, 0.34, 'emerging'],
      ['Left motor cortex', 'Left corticospinal tract', 0.22, -0.27, 'reduced'],
      ['Supplementary motor area', 'Primary motor cortex (M1)', 0.65, 0.12, 'strengthened'],
      ['Cerebellar vermis', 'Bilateral thalamus', 0.71, 0.24, 'emerging'],
      ['Bilateral thalamus', 'Right premotor cortex', 0.74, 0.18, 'strengthened'],
      ['Right parietal association', 'Right premotor cortex', 0.62, 0.15, 'emerging'],
      ['Primary motor cortex (M1)', 'Left somatosensory', 0.58, -0.05, 'stable']
    ];

    for (let i = 0; i < connections.length; i++) {
      const [src, tgt, str, delta, st] = connections[i];
      await db.query(`
        INSERT INTO connectivity (id, scan_id, patient_id, source_region, target_region, strength, delta_change, state)
        VALUES ($1, $2, 'PAT-0248', $3, $4, $5, $6, $7)
      `, [`con-0248-${i}`, scanM6Id, src, tgt, str, delta, st]);
    }

    // Graph data for Brain Network
    const graphNodes = [
      { id: 'n0', label: 'Right Premotor', x: 28, y: 29, color: 'blue', status: 'preserved', importance: 0.72 },
      { id: 'n1', label: 'SMA Emerging', x: 44, y: 20, color: 'cyan', status: 'emerging', importance: 0.88 },
      { id: 'n2', label: 'Contra Premotor', x: 60, y: 28, color: 'violet', status: 'compensatory', importance: 0.82 },
      { id: 'n3', label: 'Cerebellar Relays', x: 72, y: 43, color: 'cyan', status: 'emerging', importance: 0.65 },
      { id: 'n4', label: 'Sensory Integration', x: 62, y: 60, color: 'green', status: 'strengthened', importance: 0.76 },
      { id: 'n5', label: 'Parietal Assoc', x: 44, y: 68, color: 'blue', status: 'preserved', importance: 0.68 },
      { id: 'n6', label: 'Prefrontal Relay', x: 30, y: 59, color: 'amber', status: 'weak', importance: 0.52 },
      { id: 'n7', label: 'Motor Executive Hub', x: 50, y: 45, color: 'cyan', status: 'emerging', importance: 0.85 },
      { id: 'n8', label: 'Striatal Loop', x: 38, y: 43, color: 'blue', status: 'preserved', importance: 0.64 },
      { id: 'n9', label: 'Contralateral Hub', x: 56, y: 38, color: 'violet', status: 'compensatory', importance: 0.79 },
      { id: 'n10', label: 'Lesion Zone (M1/CST)', x: 52, y: 57, color: 'red', status: 'reduced', importance: 0.31 },
      { id: 'n11', label: 'Cerebellar Vermis', x: 68, y: 65, color: 'green', status: 'strengthened', importance: 0.73 }
    ];

    const graphEdges = [
      { source: 0, target: 1, strength: 0.78, status: 'emerging', color: 'cyan' },
      { source: 1, target: 2, strength: 0.84, status: 'emerging', color: 'cyan' },
      { source: 2, target: 3, strength: 0.72, status: 'compensatory', color: 'violet' },
      { source: 3, target: 4, strength: 0.68, status: 'strengthened', color: 'green' },
      { source: 4, target: 5, strength: 0.65, status: 'preserved', color: 'blue' },
      { source: 5, target: 6, strength: 0.54, status: 'weak', color: 'amber' },
      { source: 6, target: 0, strength: 0.61, status: 'preserved', color: 'blue' },
      { source: 0, target: 8, strength: 0.69, status: 'preserved', color: 'blue' },
      { source: 8, target: 7, strength: 0.82, status: 'emerging', color: 'cyan' },
      { source: 7, target: 9, strength: 0.86, status: 'compensatory', color: 'violet' },
      { source: 9, target: 2, strength: 0.79, status: 'compensatory', color: 'violet' },
      { source: 7, target: 10, strength: 0.28, status: 'reduced', color: 'red' },
      { source: 10, target: 4, strength: 0.30, status: 'reduced', color: 'red' },
      { source: 10, target: 5, strength: 0.32, status: 'reduced', color: 'red' },
      { source: 4, target: 11, strength: 0.75, status: 'strengthened', color: 'green' },
      { source: 11, target: 3, strength: 0.71, status: 'strengthened', color: 'green' },
      { source: 8, target: 10, strength: 0.24, status: 'reduced', color: 'red' },
      { source: 1, target: 7, strength: 0.88, status: 'emerging', color: 'cyan' }
    ];

    await db.query(`
      INSERT INTO brain_graphs (id, scan_id, patient_id, timepoint, nodes, edges, node_centrality, community_shift)
      VALUES ('grp-0248-m6', $1, 'PAT-0248', 'MONTH 6', $2, $3, 0.74, '+2.1σ')
    `, [scanM6Id, JSON.stringify(graphNodes), JSON.stringify(graphEdges)]);

    // GNN Analysis
    await db.query(`
      INSERT INTO gnn_analyses (id, scan_id, patient_id, input_nodes_count, message_passing_layers, candidate_pathways_count, emergent_signal_description, confidence, features)
      VALUES
      ('gnn-0248-m6', $1, 'PAT-0248', 42, 3, 3,
       'Information density is rerouting through the right premotor ↔ SMA edge. 3-layer message passing indicates distributed contralateral network stabilizing output.',
       0.82,
       '{"layer_weights": [0.38, 0.52, 0.82], "eigenvector_shift": 2.1, "spectral_gap": 0.44}')
    `, [scanM6Id]);

    // Reorganization Engine
    await db.query(`
      INSERT INTO reorganization_analyses (id, patient_id, base_timepoint, target_timepoint, observed_loss, observed_loss_metric, inferred_shift, inferred_shift_metric, potential_pathway, potential_pathway_detail, strengthened_edges, reduced_edges, emerging_edges, stable_edges)
      VALUES
      ('reorg-0248', 'PAT-0248', 'BASELINE', 'MONTH 6',
       'Reduced left motor output', '−27% edge weight',
       'Distributed motor support', '3 emerging edges',
       'Compensatory pathway', 'right premotor → SMA',
       '["SMA ↔ Primary Motor", "Cerebellar ↔ Thalamus", "Thalamus ↔ Premotor"]',
       '["Left Motor ↔ Left CST", "Left CST ↔ Spinal output"]',
       '["Right Premotor ↔ SMA", "Cerebellar Vermis ↔ Thalamus", "Parietal Assoc ↔ Right Premotor"]',
       '["Primary Motor ↔ Somatosensory", "Bilateral Thalamus Gating"]'
      )
    `);

    // Potential Pathways
    await db.query(`
      INSERT INTO potential_pathways (id, patient_id, scan_id, index_num, name, label, score, tone, pathway_nodes, supporting_features)
      VALUES
      ('path-0248-1', 'PAT-0248', $1, '01', 'Right premotor → SMA', 'strongest candidate', 0.82, 'violet', '["Right premotor", "SMA", "Contralateral Motor Output"]', 'Contralateral cortical rerouting with +34% connectivity increase'),
      ('path-0248-2', 'PAT-0248', $1, '02', 'Cerebellum → motor cortex', 'supporting candidate', 0.64, 'cyan', '["Cerebellar vermis", "Dentate nucleus", "Thalamus", "Motor cortex"]', 'Subcortical feedback loop reinforcing fine motor execution'),
      ('path-0248-3', 'PAT-0248', $1, '03', 'Parietal → premotor', 'exploratory candidate', 0.48, 'amber', '["Right parietal association", "Superior parietal lobule", "Premotor cortex"]', 'Sensory-guided motor compensation during grasping tasks')
    `, [scanM6Id]);

    // AI Insights
    await db.query(`
      INSERT INTO insights (id, patient_id, quote, summary, what_changed, what_emerged, what_requires_review)
      VALUES
      ('ins-0248', 'PAT-0248',
       '“The network is not returning to baseline. It is finding a new equilibrium.”',
       'Prototype analysis suggests distributed motor support is emerging in the right premotor and supplementary motor regions.',
       'Left motor ↔ corticospinal connectivity reduced by 27% following focal ischemic injury.',
       'Right premotor ↔ SMA edge strengthened (+34%), establishing a functional compensatory corridor.',
       'Clinical relevance of pathway candidates remains undetermined and requires neurologist evaluation.'
      )
    `);

    // Report
    await db.query(`
      INSERT INTO reports (id, patient_id, title, subtitle, primary_signal_title, primary_signal_text, candidate_count, clinical_notes, content)
      VALUES
      ('rep-0248', 'PAT-0248',
       'Longitudinal brain network reorganization',
       'Arjun Rao · Ischemic stroke · Baseline → Month 6',
       'Distributed motor support is emerging.',
       'Month 6 network topology shows increased information density through right premotor and supplementary motor regions while left corticospinal connectivity remains reduced.',
       3,
       'Patient demonstrates significant clinical motor improvement consistent with compensatory reorganization. Continue task-specific motor neurorehabilitation.',
       '{"scan_count": 2, "initial_finding": "Left corticospinal disruption with contralateral motor compensation", "network_integrity": 0.82, "candidate_pathways": ["Right premotor → SMA", "Cerebellum → motor cortex", "Parietal → premotor"]}'
      )
    `);
  }
}
