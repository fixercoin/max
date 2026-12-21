import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useAppContext } from '../../context/AppContext';

interface ReminderPost {
  id: string;
  tokenMint: string | null;
  tokenName: string | null;
  tokenSymbol: string | null;
  message: string;
  createdAt: number;
}

const Reminder: React.FC = () => {
  const { deployedTokens } = useAppContext();
  const [posts, setPosts] = useState<ReminderPost[]>([]);
  const [tokenMint, setTokenMint] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [status, setStatus] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const composerDialog = useRef<HTMLDialogElement>(null);

  const loadPosts = useCallback(async (cursor?: string, append = false) => {
    try {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const response = await fetch(`/api/token-posts${query}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Could not load community posts (${response.status})`);
      setPosts((current) => append ? [...current, ...(data.posts || [])] : data.posts || []);
      setNextCursor(data.cursor || null);
      setStatus('');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not load community posts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadPosts(); }, [loadPosts]);

  const handlePost = async (event: FormEvent) => {
    event.preventDefault();
    const text = message.trim();
    if (!text || posting) return;

    const token = deployedTokens.find((item) => item.mint === tokenMint);
    setPosting(true);
    setStatus('');
    try {
      const response = await fetch('/api/token-posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          tokenMint: token?.mint || null,
          tokenName: token?.name || null,
          tokenSymbol: token?.symbol || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Could not publish post (${response.status})`);
      setPosts((current) => [data.post, ...current]);
      setMessage('');
      setTokenMint('');
      composerDialog.current?.close();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not publish post');
    } finally {
      setPosting(false);
    }
  };

  return (
    <section className="reminder-page">
      <header className="reminder-header">
        <div>
          <h1>Community Reminders</h1>
          <p>Share token callouts, updates, and suggestions with the community.</p>
        </div>
        <div className="reminder-header-actions">
          <span className="reminder-count">{posts.length} POSTS</span>
          <button className="reminder-create-button" type="button" onClick={() => composerDialog.current?.showModal()}>CREATE POST</button>
        </div>
      </header>

      <div className="reminder-feed" aria-live="polite">
        {loading ? (
          <div className="reminder-empty">Loading community posts…</div>
        ) : posts.length === 0 ? (
          <div className="reminder-empty">No posts yet. Start the conversation.</div>
        ) : (
          posts.map((post) => (
            <article className="reminder-post" key={post.id}>
              <div className="reminder-post-topline">
                <span className="reminder-token-tag">
                  {post.tokenSymbol || post.tokenName || 'COMMUNITY'}
                </span>
                <time dateTime={new Date(post.createdAt).toISOString()}>
                  {new Date(post.createdAt).toLocaleString()}
                </time>
              </div>
              {post.tokenName && <div className="reminder-token-name">{post.tokenName}</div>}
              <p>{post.message}</p>
              {post.tokenMint && <code title={post.tokenMint}>{post.tokenMint}</code>}
            </article>
          ))
        )}
        {!loading && nextCursor && (
          <button className="reminder-load-more" type="button" onClick={() => loadPosts(nextCursor, true)}>LOAD MORE POSTS</button>
        )}
      </div>

      {status && <div className="reminder-status" role="status">{status}</div>}

      <dialog className="reminder-dialog" ref={composerDialog} aria-labelledby="reminder-dialog-title">
        <form className="reminder-composer" onSubmit={handlePost}>
          <div className="reminder-dialog-header">
            <h2 id="reminder-dialog-title">Create Post</h2>
            <button className="reminder-close-button" type="button" aria-label="Close dialog" onClick={() => composerDialog.current?.close()}>×</button>
          </div>
          <label htmlFor="reminder-token">Token</label>
          <select id="reminder-token" value={tokenMint} onChange={(event) => setTokenMint(event.target.value)}>
            <option value="">General community post</option>
            {deployedTokens.map((token) => (
              <option key={token.mint} value={token.mint}>{token.name} ({token.symbol})</option>
            ))}
          </select>
          <label htmlFor="reminder-message">Your post</label>
          <textarea
            id="reminder-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Write a token callout or suggestion…"
            maxLength={1000}
            rows={4}
            required
          />
          <div className="reminder-compose-footer">
            <span>{status}</span>
            <span>{message.length}/1000</span>
          </div>
          <button className="reminder-submit-button" type="submit" disabled={posting || !message.trim()}>{posting ? 'POSTING…' : 'CREATE POST'}</button>
        </form>
      </dialog>

      <style>{`
        .reminder-page { min-height: 100%; height: 100%; display: flex; flex-direction: column; gap: 20px; padding: 28px clamp(16px, 4vw, 56px); background: linear-gradient(135deg, #0f1419 0%, #151d28 100%); color: #e6edf5; text-transform: uppercase; }
        .reminder-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; max-width: 1100px; width: 100%; margin: 0 auto; }
        .reminder-header h1 { margin: 0; color: #8eb9e8; font-size: clamp(22px, 4vw, 32px); letter-spacing: 1px; }
        .reminder-header p { margin: 8px 0 0; color: #8e9bae; font-size: 14px; }
        .reminder-header-actions { display: flex; align-items: center; gap: 10px; }
        .reminder-count { color: #8eb9e8; background: rgba(108, 155, 210, .12); border: 1px solid #2d4560; border-radius: 999px; padding: 8px 12px; font-size: 11px; font-weight: 700; white-space: nowrap; }
        .reminder-create-button, .reminder-submit-button { border: 0; border-radius: 8px; padding: 11px 16px; color: #0a0e15; background: #8eb9e8; font-size: 11px; font-weight: 800; letter-spacing: .7px; cursor: pointer; white-space: nowrap; }
        .reminder-status { max-width: 1100px; width: 100%; margin: 0 auto; color: #e6a5a5; font-size: 12px; }
        .reminder-dialog { width: min(520px, calc(100vw - 32px)); padding: 0; color: #e6edf5; background: #101722; border: 1px solid #2a3545; border-radius: 14px; box-shadow: 0 24px 70px rgba(0, 0, 0, .5); }
        .reminder-dialog::backdrop { background: rgba(3, 6, 10, .72); backdrop-filter: blur(3px); }
        .reminder-dialog-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
        .reminder-dialog-header h2 { margin: 0; color: #8eb9e8; font-size: 18px; letter-spacing: .5px; }
        .reminder-close-button { border: 0; padding: 2px 6px; color: #8e9bae; background: transparent; font-size: 24px; line-height: 1; cursor: pointer; }
        .reminder-feed { display: flex; flex: 1; flex-direction: column; gap: 12px; max-width: 1100px; width: 100%; margin: 0 auto; min-height: 180px; }
        .reminder-empty { display: grid; flex: 1; min-height: 160px; place-items: center; color: #708096; border: 1px dashed #2a3545; border-radius: 12px; text-align: center; padding: 24px; }
        .reminder-load-more { align-self: center; padding: 10px 16px; color: #8eb9e8; background: #101722; border: 1px solid #2d4560; border-radius: 8px; font-size: 11px; font-weight: 700; cursor: pointer; }
        .reminder-post { padding: 16px 18px; background: rgba(12, 17, 26, .9); border: 1px solid #232a36; border-radius: 12px; }
        .reminder-post-topline { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        .reminder-token-tag { color: #8eb9e8; background: rgba(108, 155, 210, .12); border-radius: 5px; padding: 4px 8px; font-size: 11px; font-weight: 800; letter-spacing: .5px; }
        .reminder-post time { color: #708096; font-size: 11px; }
        .reminder-token-name { margin-top: 10px; font-weight: 700; font-size: 14px; }
        .reminder-post p { margin: 10px 0 0; color: #d3dce8; font-size: 14px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
        .reminder-post code { display: block; overflow: hidden; margin-top: 10px; color: #73869d; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; text-transform: none; }
        .reminder-composer { box-sizing: border-box; width: 100%; margin: 0; padding: 24px; background: #101722; border-radius: 14px; }
        .reminder-composer label { display: block; margin: 0 0 7px; color: #8e9bae; font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; }
        .reminder-composer select, .reminder-composer textarea { box-sizing: border-box; width: 100%; margin-bottom: 12px; padding: 11px 12px; color: #e6edf5; background: #0a0e15; border: 1px solid #2a3545; border-radius: 8px; font: inherit; }
        .reminder-composer textarea { resize: vertical; min-height: 100px; margin: 0; line-height: 1.4; }
        .reminder-composer select:focus, .reminder-composer textarea:focus { outline: none; border-color: #6c9bd2; }
        .reminder-compose-footer { display: flex; justify-content: space-between; gap: 12px; margin-top: 8px; color: #708096; font-size: 11px; }
        .reminder-submit-button { width: 100%; margin-top: 16px; }
        .reminder-submit-button:disabled { opacity: .5; cursor: not-allowed; }
        @media (max-width: 480px) {
          .reminder-page { min-height: calc(100vh - 116px); height: auto; gap: 14px; padding: 18px 12px 16px; }
          .reminder-header { align-items: flex-start; }
          .reminder-header p { font-size: 12px; line-height: 1.5; }
          .reminder-header-actions { align-items: flex-end; flex-direction: column; }
          .reminder-count { padding: 6px 8px; }
          .reminder-create-button { padding: 9px 10px; }
          .reminder-post { padding: 14px; }
          .reminder-composer { padding: 18px; }
        }
      `}</style>
    </section>
  );
};

export default Reminder;
