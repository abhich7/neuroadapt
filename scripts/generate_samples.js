import fs from 'fs';
import path from 'path';

function createNiftiFile(dims = [64, 64, 36], description = 'NEUROADAPT Synthetic NIfTI-1 Scan') {
  const header = Buffer.alloc(352);
  // sizeof_hdr = 348
  header.writeInt32LE(348, 0);

  // dim
  header.writeInt16LE(3, 40); // 3 dimensions
  header.writeInt16LE(dims[0], 42);
  header.writeInt16LE(dims[1], 44);
  header.writeInt16LE(dims[2], 46);
  header.writeInt16LE(1, 48);

  // datatype = 2 (uint8)
  header.writeInt16LE(2, 70);
  header.writeInt16LE(8, 72); // bitpix

  // pixdim
  header.writeFloatLE(1.0, 76);
  header.writeFloatLE(1.0, 80);
  header.writeFloatLE(1.0, 84);
  header.writeFloatLE(1.0, 88);

  // vox_offset = 352
  header.writeFloatLE(352.0, 108);

  // descrip
  header.write(description.slice(0, 79), 148, 'ascii');

  // magic 'n+1\0'
  header.write('n+1\0', 344, 'ascii');

  // Voxel data (synthetic brain volume)
  const totalVoxels = dims[0] * dims[1] * dims[2];
  const voxels = Buffer.alloc(totalVoxels);

  const cx = dims[0] / 2;
  const cy = dims[1] / 2;
  const cz = dims[2] / 2;
  const rx = dims[0] * 0.42;
  const ry = dims[1] * 0.44;
  const rz = dims[2] * 0.45;

  let idx = 0;
  for (let z = 0; z < dims[2]; z++) {
    for (let y = 0; y < dims[1]; y++) {
      for (let x = 0; x < dims[0]; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const dz = (z - cz) / rz;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq <= 1.0) {
          // Inside brain ellipsoid
          let intensity = 120 + Math.floor(Math.sin(x * 0.4) * 25 + Math.cos(y * 0.3) * 20);
          // Simulate focal lesion asymmetry on left side (x < cx)
          if (x < cx && y > cy * 0.6 && y < cy * 1.4 && z > cz * 0.7 && z < cz * 1.3) {
            intensity = Math.max(10, intensity - 65); // focal hypointensity
          }
          voxels[idx] = Math.min(255, Math.max(0, intensity));
        } else {
          voxels[idx] = 0;
        }
        idx++;
      }
    }
  }

  return Buffer.concat([header, voxels]);
}

function createDicomFile(patientName = 'Arjun Rao', modality = 'MR') {
  const buf = Buffer.alloc(512 + 256 * 256 * 2);
  // 128 bytes preamble
  buf.fill(0, 0, 128);
  // DICM magic
  buf.write('DICM', 128, 'ascii');

  // Tags
  // (0008,0060) Modality
  buf.writeUInt16LE(0x0008, 132);
  buf.writeUInt16LE(0x0060, 134);
  buf.write('CS', 136, 'ascii');
  buf.writeUInt16LE(2, 138);
  buf.write(modality, 140, 'ascii');

  // (0010,0010) Patient's Name
  buf.writeUInt16LE(0x0010, 142);
  buf.writeUInt16LE(0x0010, 144);
  buf.write('PN', 146, 'ascii');
  const nameLen = patientName.length;
  buf.writeUInt16LE(nameLen, 148);
  buf.write(patientName, 150, 'ascii');

  // Fill synthetic image slice
  const pixelOffset = 512;
  for (let i = pixelOffset; i < buf.length; i += 2) {
    const val = Math.floor(800 + Math.random() * 400);
    buf.writeUInt16LE(val, i);
  }

  return buf;
}

const uploadsDir = path.resolve(process.cwd(), 'uploads');
const sampleDir = path.resolve(process.cwd(), 'public/sample-scans');
fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(sampleDir, { recursive: true });

// Generate seed files
fs.writeFileSync(path.join(uploadsDir, 'PAT-0248_M0_baseline_t1.nii'), createNiftiFile([64, 64, 36], 'PAT-0248 Baseline T1 MPRAGE'));
fs.writeFileSync(path.join(uploadsDir, 'PAT-0248_M6_resting_state.nii'), createNiftiFile([64, 64, 36], 'PAT-0248 Month 6 resting-state fMRI'));
fs.writeFileSync(path.join(sampleDir, 'sample_baseline_mri.nii'), createNiftiFile([64, 64, 36], 'Sample Baseline Neuroimaging T1'));
fs.writeFileSync(path.join(sampleDir, 'sample_month6_fmri.nii'), createNiftiFile([64, 64, 36], 'Sample Month 6 Neuroreorganization fMRI'));
fs.writeFileSync(path.join(sampleDir, 'sample_structural_scan.dcm'), createDicomFile('Arjun Rao', 'MR'));

console.log('Sample medical imaging files generated successfully.');
