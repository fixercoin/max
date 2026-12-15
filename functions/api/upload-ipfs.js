export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!file) {
      return new Response(JSON.stringify({ error: 'No file provided' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const pinataForm = new FormData();
    pinataForm.append('file', file);

    const pinataRes = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.PINATA_JWT}`,
      },
      body: pinataForm,
    });

    const pinataData = await pinataRes.json();

    if (!pinataRes.ok) {
      return new Response(JSON.stringify({ error: pinataData }), {
        status: pinataRes.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(
      JSON.stringify({
        ipfsUri: `ipfs://${pinataData.IpfsHash}`,
        url: `https://gateway.pinata.cloud/ipfs/${pinataData.IpfsHash}`,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
