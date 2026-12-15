import express from 'express';
import multer from 'multer';
import fetch from 'node-fetch';
import cors from 'cors';

const app = express();
app.use(cors());
const upload = multer({ storage: multer.memoryStorage() });

app.post('/api/upload-ipfs', upload.single('file'), async (req, res) => {
  try {
    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);

    const r = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.PINATA_JWT}` },
      body: form,
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error || 'Pinata error');
    res.json({ ipfsUri: `ipfs://${data.IpfsHash}`, url: `https://gateway.pinata.cloud/ipfs/${data.IpfsHash}` });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.listen(3001, () => console.log('IPFS proxy on :3001'));
