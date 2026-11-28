'use client';

import { useEffect } from 'react';

export function TableSortEnhancer() {
  useEffect(() => {
    const setupTable = (table: HTMLTableElement) => {
      if (table.dataset.sortEnabled === 'true') return;
      table.dataset.sortEnabled = 'true';

      const turkishCollator = new Intl.Collator('tr-TR', {
        numeric: true,
        sensitivity: 'base',
      });

      const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead th'));
      headers.forEach((header, index) => {
        const label = header.textContent?.trim();
        if (!label) return;

        header.style.cursor = 'pointer';
        header.style.userSelect = 'none';
        header.title = 'Artan/Azalan sırala';

        const indicator = document.createElement('span');
        indicator.className = 'ml-1 inline-block w-3 text-[10px] text-neutral-400';
        indicator.setAttribute('aria-hidden', 'true');
        indicator.textContent = '↕';
        header.appendChild(indicator);

        const onClick = () => {
          const direction = header.dataset.sortDirection === 'asc' ? 'desc' : 'asc';

          headers.forEach((other) => {
            if (other !== header) {
              delete other.dataset.sortDirection;
              const icon = other.querySelector(':scope > [aria-hidden="true"]');
              if (icon) icon.textContent = '↕';
            }
          });

          header.dataset.sortDirection = direction;
          indicator.textContent = direction === 'asc' ? '↑' : '↓';

          const tbody = table.querySelector('tbody');
          if (!tbody) return;
          const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(':scope > tr'))
            .filter((row) => !(row.children[0] as HTMLElement)?.hasAttribute('colspan'));
          if (rows.length < 2) return;

          const compareValue = (row: HTMLTableRowElement) => {
            const cell = row.children[index] as HTMLElement | undefined;
            if (!cell) return { type: 'text' as const, value: '' };

            let raw = '';
            if (cell.dataset.sortValue) {
              raw = cell.dataset.sortValue;
            } else if (cell.dataset.sortLabel) {
              raw = cell.dataset.sortLabel;
            } else {
              const primary = cell.querySelector<HTMLElement>('[data-sort-label], .font-medium, strong, b');
              if (primary?.textContent?.trim()) {
                raw = primary.textContent.replace(/\u00a0/g, ' ').trim();
              } else {
                const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
                let textNode: Text | null;
                while ((textNode = walker.nextNode() as Text | null)) {
                  const value = textNode.textContent?.replace(/\u00a0/g, ' ').trim();
                  if (value) {
                    raw = value;
                    break;
                  }
                }
              }
              if (!raw) raw = cell.textContent?.replace(/\u00a0/g, ' ').trim() || '';
            }

            raw = raw.trim();
            const cleaned = raw.replace(/\./g, '').replace(/,/g, '.').replace(/[^0-9.-]/g, '');
            if (cleaned && /^-?\d+(\.\d+)?$/.test(cleaned)) {
              return { type: 'number' as const, value: Number(cleaned) };
            }

            const dateMatch = /^(\d{1,2})\s+([A-Za-zÇĞİÖŞÜçğışöü]+)\s+(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(raw);
            if (dateMatch) {
              const months: Record<string, number> = { ocak:0, şub:1, şubat:1, mart:2, nis:3, nisan:3, may:4, mayıs:4, haz:5, haziran:5, tem:6, temmuz:6, ağu:7, ağustos:7, eyl:8, eylül:8, eki:9, ekim:9, kas:10, kasım:10, ara:11, aralık:11 };
              const month = months[dateMatch[2].toLocaleLowerCase('tr-TR')];
              if (month !== undefined) {
                return { type: 'number' as const, value: Date.UTC(Number(dateMatch[3]), month, Number(dateMatch[1]), Number(dateMatch[4] || 0), Number(dateMatch[5] || 0)) };
              }
            }

            const iso = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.exec(raw);
            if (iso) return { type: 'number' as const, value: Date.parse(raw) };

            return { type: 'text' as const, value: raw };
          };

          const turkishAlphabetKey = (value: string) => {
            const normalized = value
              .normalize('NFKC')
              .toLocaleLowerCase('tr-TR')
              .replace(/['"“”‘’.,_\-()\[\]{}]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            const alphabet = 'a b c ç d e f g ğ h ı i İ j k l m n o ö p r s ş t u ü v y z'.split(' ');
            const positions: Record<string, number> = {};
            const chars = 'abcçdefgğhıijklmnoöprsştuüvyz'.split('');
            chars.forEach((char, index) => { positions[char] = index; });
            return normalized
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .split('')
              .map((char) => String(positions[char] ?? 99).padStart(2, '0'))
              .join('');
          };

          const compareTurkishText = (left: string, right: string) => {
            const alphabet = 'abcçdefgğhıijklmnoöprsştuüvyz';
            const normalize = (value: string) => value
              .normalize('NFKC')
              .toLocaleLowerCase('tr-TR')
              .replace(/['"“”‘’.,_\-()\[\]{}]/g, ' ') 
              .replace(/\s+/g, ' ')
              .trim();
            const a = normalize(left);
            const b = normalize(right);

            let ai = 0;
            let bi = 0;
            while (ai < a.length && bi < b.length) {
              const ac = a[ai];
              const bc = b[bi];
              if (ac === bc) {
                ai++;
                bi++;
                continue;
              }
              const ap = alphabet.indexOf(ac);
              const bp = alphabet.indexOf(bc);
              const av = ap >= 0 ? ap : 100;
              const bv = bp >= 0 ? bp : 100;
              if (av !== bv) return av - bv;
              ai++;
              bi++;
            }
            return a.length - b.length;
          };

          rows.map((row, originalIndex) => ({ row, originalIndex, key: compareValue(row) }))
            .sort((a, b) => {
              let result = 0;
              if (a.key.type === 'number' && b.key.type === 'number') {
                result = a.key.value - b.key.value;
              } else {
                result = compareTurkishText(String(a.key.value), String(b.key.value));
              }
              if (!result) result = a.originalIndex - b.originalIndex;
              return direction === 'asc' ? result : -result;
            })
            .forEach(({ row }) => tbody.appendChild(row));
        };

        header.addEventListener('click', onClick);
      });
    };

    const setupAll = () => document.querySelectorAll<HTMLTableElement>('table').forEach(setupTable);
    setupAll();
    const observer = new MutationObserver(setupAll);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
