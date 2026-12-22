import { useState } from 'react';
import {
  openSafeAtlassianUrl,
  triggerRippleCreateRecoveryTasks,
  triggerRippleCreateWarRoom,
} from '../api/bridgeClient';
import type {
  CreateRecoveryTasksResult,
  CreateWarRoomPageResult,
  ResolverFailure,
} from '../types/rippleCard';
import {
  type RippleCardViewModel,
  isSafeAtlassianUrl,
  validateVendorKeyInput,
  validateWarRoomForm,
} from '../utils/rippleModel';

export interface RippleMitigationBarProps {
  readonly viewModel: RippleCardViewModel;
  readonly onActionSuccess: () => void;
}

type ActiveFormMode = 'none' | 'warroom' | 'tasks';

export function RippleMitigationBar({
  viewModel,
  onActionSuccess,
}: RippleMitigationBarProps) {
  const [formMode, setFormMode] = useState<ActiveFormMode>('none');

  // War-Room state
  const [spaceKey, setSpaceKey] = useState<string>('OPS');
  const [title, setTitle] = useState<string>('');
  const [warRoomError, setWarRoomError] = useState<string | null>(null);
  const [confirmWarRoom, setConfirmWarRoom] = useState<boolean>(false);
  const [creatingWarRoom, setCreatingWarRoom] = useState<boolean>(false);
  const [warRoomFailure, setWarRoomFailure] = useState<ResolverFailure | null>(null);
  const [warRoomResult, setWarRoomResult] = useState<CreateWarRoomPageResult | null>(null);
  const [navNote, setNavNote] = useState<string | null>(null);

  // Recovery Tasks state
  const [vendorKeyInput, setVendorKeyInput] = useState<string>('');
  const [vendorError, setVendorError] = useState<string | null>(null);
  const [confirmTasks, setConfirmTasks] = useState<boolean>(false);
  const [creatingTasks, setCreatingTasks] = useState<boolean>(false);
  const [tasksFailure, setTasksFailure] = useState<ResolverFailure | null>(null);
  const [tasksResult, setTasksResult] = useState<CreateRecoveryTasksResult | null>(null);

  if (!viewModel.canTriggerMitigation || !viewModel.mitigationIncidentKey) {
    return null;
  }

  const incidentKey = viewModel.mitigationIncidentKey;

  const handlePrepareWarRoom = () => {
    const check = validateWarRoomForm({ spaceKey, title });
    if (!check.valid) {
      setWarRoomError(check.error ?? 'Invalid Confluence parameters.');
      setConfirmWarRoom(false);
      return;
    }
    setWarRoomError(null);
    setWarRoomFailure(null);
    setConfirmWarRoom(true);
  };

  const handleConfirmWarRoom = async () => {
    const check = validateWarRoomForm({ spaceKey, title });
    if (!check.valid) {
      setWarRoomError(check.error ?? 'Invalid Confluence parameters.');
      setConfirmWarRoom(false);
      return;
    }

    setCreatingWarRoom(true);
    setWarRoomFailure(null);
    const res = await triggerRippleCreateWarRoom({
      incidentKey,
      spaceKey: check.spaceKey,
      ...(check.title !== undefined ? { title: check.title } : {}),
    });
    setCreatingWarRoom(false);
    setConfirmWarRoom(false);

    if (!res.ok) {
      setWarRoomFailure(res);
      return;
    }
    setWarRoomResult(res.data);
    setNavNote(null);
    onActionSuccess();
  };

  const handlePrepareTasks = () => {
    const check = validateVendorKeyInput(vendorKeyInput);
    if (!check.valid) {
      setVendorError(check.error ?? 'Invalid vendor key.');
      setConfirmTasks(false);
      return;
    }
    setVendorError(null);
    setTasksFailure(null);
    setConfirmTasks(true);
  };

  const handleConfirmTasks = async () => {
    const check = validateVendorKeyInput(vendorKeyInput);
    if (!check.valid) {
      setVendorError(check.error ?? 'Invalid vendor key.');
      setConfirmTasks(false);
      return;
    }

    setCreatingTasks(true);
    setTasksFailure(null);
    const res = await triggerRippleCreateRecoveryTasks({
      incidentKey,
      ...(check.vendorKey !== undefined ? { targetVendorKey: check.vendorKey } : {}),
    });
    setCreatingTasks(false);
    setConfirmTasks(false);

    if (!res.ok) {
      setTasksFailure(res);
      return;
    }
    setTasksResult(res.data);
    onActionSuccess();
  };

  const handleOpenWarRoom = async (webUrl: string) => {
    const opened = await openSafeAtlassianUrl(webUrl);
    if (!opened) {
      setNavNote(
        isSafeAtlassianUrl(webUrl)
          ? `Verified safe URL (${webUrl}). Direct opening applies inside Jira Cloud.`
          : 'Blocked unsafe or unrecognized Confluence URL.',
      );
    }
  };

  return (
    <section
      style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
      aria-label="Recovery actions"
    >
      <div className="rc-action-row">
        <button
          type="button"
          className="rc-btn rc-btn-primary"
          onClick={() => setFormMode((m) => (m === 'warroom' ? 'none' : 'warroom'))}
        >
          Create War-Room Page
        </button>

        <button
          type="button"
          className="rc-btn"
          onClick={() => setFormMode((m) => (m === 'tasks' ? 'none' : 'tasks'))}
        >
          Create Recovery Tasks
        </button>
      </div>

      {formMode === 'warroom' ? (
        <div className="rc-form-box">
          <div style={{ fontWeight: 700, fontSize: '12px' }}>
            Confluence War Room ({incidentKey})
          </div>

          <label className="rc-field-label">
            Confluence space key
            <input
              type="text"
              className="rc-input"
              value={spaceKey}
              onChange={(e) => setSpaceKey(e.target.value)}
              placeholder="OPS"
            />
          </label>

          <label className="rc-field-label">
            Title (optional)
            <input
              type="text"
              className="rc-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`[SupplyPulse War Room] ${incidentKey}`}
            />
          </label>

          {warRoomError ? (
            <div style={{ color: 'var(--rc-critical)', fontWeight: 600, fontSize: '11.5px' }}>
              {warRoomError}
            </div>
          ) : null}

          {warRoomFailure ? (
            <div className="rc-banner" role="alert">
              <strong>
                [{warRoomFailure.error.code}] {warRoomFailure.error.message}
              </strong>
              <span className="rc-mono">Correlation ID: {warRoomFailure.meta.correlationId}</span>
            </div>
          ) : null}

          {!confirmWarRoom ? (
            <button
              type="button"
              className="rc-btn rc-btn-primary"
              disabled={creatingWarRoom}
              onClick={handlePrepareWarRoom}
            >
              {creatingWarRoom ? 'Creating...' : 'Create War-Room Page'}
            </button>
          ) : (
            <div className="rc-confirm-box">
              <span>
                Create Confluence War-Room page in &quot;{spaceKey.trim()}&quot;?
              </span>
              <div className="rc-action-row">
                <button
                  type="button"
                  className="rc-btn rc-btn-primary"
                  disabled={creatingWarRoom}
                  onClick={() => void handleConfirmWarRoom()}
                >
                  {creatingWarRoom ? 'Creating...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  className="rc-btn"
                  disabled={creatingWarRoom}
                  onClick={() => setConfirmWarRoom(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {warRoomResult ? (
            <div className="rc-toast">
              <div>
                Created page #{warRoomResult.pageId}: {warRoomResult.title}
              </div>
              <div className="rc-action-row">
                <button
                  type="button"
                  className="rc-btn"
                  disabled={!isSafeAtlassianUrl(warRoomResult.webUrl)}
                  onClick={() => void handleOpenWarRoom(warRoomResult.webUrl)}
                >
                  Open page
                </button>
              </div>
              {navNote ? <div style={{ fontSize: '11px' }}>{navNote}</div> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {formMode === 'tasks' ? (
        <div className="rc-form-box">
          <div style={{ fontWeight: 700, fontSize: '12px' }}>
            Jira Recovery Subtasks ({incidentKey})
          </div>

          <label className="rc-field-label">
            Target backup vendor key (optional)
            <input
              type="text"
              className="rc-input rc-mono"
              value={vendorKeyInput}
              onChange={(e) => setVendorKeyInput(e.target.value)}
              placeholder="e.g. VND-PANASONIC-JP"
            />
          </label>

          {vendorError ? (
            <div style={{ color: 'var(--rc-critical)', fontWeight: 600, fontSize: '11.5px' }}>
              {vendorError}
            </div>
          ) : null}

          {tasksFailure ? (
            <div className="rc-banner" role="alert">
              <strong>
                [{tasksFailure.error.code}] {tasksFailure.error.message}
              </strong>
              <span className="rc-mono">Correlation ID: {tasksFailure.meta.correlationId}</span>
            </div>
          ) : null}

          {!confirmTasks ? (
            <button
              type="button"
              className="rc-btn rc-btn-primary"
              disabled={creatingTasks}
              onClick={handlePrepareTasks}
            >
              {creatingTasks ? 'Creating...' : 'Create Recovery Tasks'}
            </button>
          ) : (
            <div className="rc-confirm-box">
              <span>
                Create Jira recovery subtasks for {incidentKey}?
              </span>
              <div className="rc-action-row">
                <button
                  type="button"
                  className="rc-btn rc-btn-primary"
                  disabled={creatingTasks}
                  onClick={() => void handleConfirmTasks()}
                >
                  {creatingTasks ? 'Creating...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  className="rc-btn"
                  disabled={creatingTasks}
                  onClick={() => setConfirmTasks(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {tasksResult ? (
            <div className="rc-toast">
              <div>
                Created {tasksResult.createdCount} recovery task(s) in {tasksResult.projectKey}:{' '}
                {tasksResult.createdTasks.map((t) => t.issueKey).join(', ')}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
