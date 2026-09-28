import { Tags } from 'lucide-react';
import { useMemo, useState } from 'react';
import { saveTaxonTagSelection } from '../db';
import { normalizeSearch } from '../domain';
import { useUiStore } from '../store';
import type { AssignedTaxonTag, TagDefinition, TagTheme } from '../types';
import { Modal, ModalDismiss } from './Modal';

export function TagChip({ tag, card = false }: { tag: AssignedTaxonTag; card?: boolean }) {
  return (
    <span
      className={`tag-chip ${card ? 'tag-chip--card' : ''}`}
      style={{ '--tag-color': tag.themeColor } as React.CSSProperties}
      aria-label={`${tag.themeLabel}: ${tag.tagLabel}`}
      title={`${tag.themeLabel}: ${tag.tagLabel}`}
    >
      <i aria-hidden="true" />
      {tag.tagLabel}
    </span>
  );
}

export function TaxonTagsSection({ tags, onEdit }: { tags: AssignedTaxonTag[]; onEdit: () => void }) {
  const grouped = useMemo(() => {
    const result = new Map<string, { label: string; tags: AssignedTaxonTag[] }>();
    for (const tag of tags) {
      const group = result.get(tag.themeId) ?? { label: tag.themeLabel, tags: [] };
      group.tags.push(tag);
      result.set(tag.themeId, group);
    }
    return [...result.values()];
  }, [tags]);

  return (
    <section className="inspector-section taxon-tags" aria-labelledby="taxon-tags-title">
      <div className="inspector-section__heading">
        <h3 id="taxon-tags-title">Tag botanici</h3>
        <button type="button" className="text-button" onClick={onEdit}>
          {tags.length ? 'Modifica' : 'Aggiungi'}
        </button>
      </div>
      {grouped.length ? (
        grouped.map((group) => (
          <div className="taxon-tags__theme" key={group.label}>
            <span className="taxon-tags__theme-label">{group.label}</span>
            <div className="tag-chip-list">
              {group.tags.map((tag) => (
                <TagChip tag={tag} key={tag.tagId} />
              ))}
            </div>
          </div>
        ))
      ) : (
        <p className="empty-state empty-state--compact">Nessun tag assegnato.</p>
      )}
    </section>
  );
}

export function TaxonTagEditorDialog({
  taxonId,
  taxonName,
  themes,
  definitions,
  assignedTagIds,
  onClose
}: {
  taxonId: string;
  taxonName: string;
  themes: TagTheme[];
  definitions: TagDefinition[];
  assignedTagIds: string[];
  onClose: () => void;
}) {
  const orderedThemes = useMemo(() => [...themes].sort((first, second) => first.order - second.order), [themes]);
  const [selected, setSelected] = useState(() => new Set(assignedTagIds));
  const [query, setQuery] = useState('');
  const [customThemeChoice, setCustomThemeChoice] = useState(orderedThemes[0]?.id ?? '__new__');
  const [customThemeLabel, setCustomThemeLabel] = useState('');
  const [customTagLabel, setCustomTagLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibleGroups = useMemo(() => {
    const normalizedQuery = normalizeSearch(query);
    return orderedThemes
      .map((theme) => ({
        theme,
        tags: definitions
          .filter((definition) => definition.themeId === theme.id)
          .sort((first, second) => first.order - second.order)
          .filter(
            (definition) =>
              !normalizedQuery || normalizeSearch(`${theme.label} ${definition.label}`).includes(normalizedQuery)
          )
      }))
      .filter((group) => group.tags.length > 0);
  }, [definitions, orderedThemes, query]);

  const toggle = (tagId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      next.has(tagId) ? next.delete(tagId) : next.add(tagId);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const wantsCustomTag = Boolean(customTagLabel.trim());
      await saveTaxonTagSelection({
        taxonId,
        selectedTagIds: selected,
        customTag: wantsCustomTag
          ? {
              ...(customThemeChoice === '__new__' ? { themeLabel: customThemeLabel } : { themeId: customThemeChoice }),
              tagLabel: customTagLabel
            }
          : undefined
      });
      useUiStore.getState().pushToast('Tag aggiornati');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Tag non salvati');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Tag di ${taxonName}`}
      subtitle="Organizza le caratteristiche in due livelli: tema e tag. Nessun tag viene assegnato automaticamente."
      onClose={onClose}
      footer={
        <>
          <ModalDismiss className="button button--ghost">Annulla</ModalDismiss>
          <button className="button button--primary" disabled={saving} onClick={() => void save()} type="button">
            <Tags size={16} /> {saving ? 'Salvataggio…' : 'Salva tag'}
          </button>
        </>
      }
    >
      <label className="tag-editor__search">
        <span>Cerca nel catalogo</span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Es. sempreverde, sicurezza…"
          autoFocus
        />
      </label>

      <div className="tag-editor__catalog">
        {visibleGroups.map(({ theme, tags }) => (
          <fieldset
            className="tag-editor__theme"
            key={theme.id}
            style={{ '--tag-color': theme.color } as React.CSSProperties}
          >
            <legend>{theme.label}</legend>
            <div className="tag-editor__options">
              {tags.map((definition) => (
                <label key={definition.id} className={selected.has(definition.id) ? 'is-selected' : ''}>
                  <input
                    type="checkbox"
                    checked={selected.has(definition.id)}
                    onChange={() => toggle(definition.id)}
                    aria-label={`${theme.label}: ${definition.label}`}
                  />
                  <span>{definition.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        {!visibleGroups.length && <p className="empty-state">Nessun tag corrisponde alla ricerca.</p>}
      </div>

      <section className="tag-editor__custom" aria-labelledby="custom-tag-title">
        <div>
          <p className="eyebrow">PERSONALIZZA</p>
          <h3 id="custom-tag-title">Crea un nuovo tag</h3>
          <p>Puoi inserirlo in un tema esistente oppure crearne uno nuovo. Verrà anche assegnato a questo taxon.</p>
        </div>
        <div className="tag-editor__custom-fields">
          <label className="form-field">
            <span>Tema</span>
            <select
              aria-label="Tema del nuovo tag"
              value={customThemeChoice}
              onChange={(event) => setCustomThemeChoice(event.target.value)}
            >
              {orderedThemes.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.label}
                </option>
              ))}
              <option value="__new__">Nuovo tema…</option>
            </select>
          </label>
          {customThemeChoice === '__new__' && (
            <label className="form-field">
              <span>Nome tema</span>
              <input
                aria-label="Nome tema"
                value={customThemeLabel}
                onChange={(event) => setCustomThemeLabel(event.target.value)}
                placeholder="Es. Collezione"
              />
            </label>
          )}
          <label className="form-field">
            <span>Nome tag</span>
            <input
              aria-label="Nome tag"
              value={customTagLabel}
              onChange={(event) => setCustomTagLabel(event.target.value)}
              placeholder="Es. Preferita"
            />
          </label>
        </div>
      </section>
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
