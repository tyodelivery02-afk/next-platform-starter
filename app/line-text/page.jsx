'use client';

import { useEffect, useState } from 'react';

async function bindings(input) {
    const response = await fetch('/api/line/bindings', input ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    } : { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '読み込みに失敗しました。');
    return data.groups;
}

export default function LineTextPage() {
    const [groups, setGroups] = useState([]);
    const [groupId, setGroupId] = useState('');
    const [url, setUrl] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    async function update(input) {
        setBusy(true);
        setError('');
        try {
            setGroups(await bindings(input));
            if (input) setUrl('');
        } catch (error) {
            setError(error.message);
        } finally {
            setBusy(false);
        }
    }
    useEffect(() => { void update(); }, []);

    return (
        <main className="bg-style text-black">
            <div className="mb-6 pr-16"><h1 className="text-2xl font-bold">LINE グループ連携</h1></div>
            <div className="table-div mb-4">
                <form className="flex flex-wrap items-center gap-3" onSubmit={event => {
                    event.preventDefault();
                    void update({ groupId, url: url.trim() });
                }}>
                    <label>グループ <input className="input-item" list="line-groups" value={groupId} required onChange={event => setGroupId(event.target.value.trim())} /></label>
                    <datalist id="line-groups">{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</datalist>
                    <label>Google スプレッドシートの URL <input className="input-item" type="url" value={url} required onChange={event => setUrl(event.target.value)} /></label>
                    <button className="select-button" disabled={busy}>保存</button>
                    <button type="button" className="orther-button" disabled={busy} onClick={() => void update()}>更新</button>
                </form>
                {error && <p role="alert" className="text-red-600 mt-3">{error}</p>}
            </div>
            <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                    <thead><tr><th className="p-2 table-title">グループ</th><th className="p-2 table-title">スプレッドシート</th><th className="p-2 table-title">操作</th></tr></thead>
                    <tbody>{groups.map(group => (
                        <tr className="table-hover" key={group.id}>
                            <td className="border p-2">{group.name && <div>{group.name}</div>}<code>{group.id}</code></td>
                            <td className="border p-2">{group.bookId ? <a href={`https://docs.google.com/spreadsheets/d/${group.bookId}/edit`} target="_blank" rel="noreferrer">{group.bookName || group.bookId}</a> : '未設定'}</td>
                            <td className="border p-2"><div className="flex gap-2">
                                <button type="button" className="select-button" disabled={busy} onClick={() => {
                                    setGroupId(group.id);
                                    setUrl(group.bookId ? `https://docs.google.com/spreadsheets/d/${group.bookId}/edit` : '');
                                }}>選択</button>
                                {group.bookId && <button type="button" className="clear-button" disabled={busy} onClick={() => void update({ groupId: group.id, remove: true })}>解除</button>}
                            </div></td>
                        </tr>
                    ))}</tbody>
                </table>
            </div>
        </main>
    );
}
