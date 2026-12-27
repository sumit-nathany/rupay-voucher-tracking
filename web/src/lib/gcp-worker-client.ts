import { GoogleAuth } from 'google-auth-library';

const GCP_TIMEOUT_MS = 8_000;

export interface CloudWorkerExecution {
  name: string;
  uid?: string;
  startTime?: string;
  completionTime?: string;
  succeeded: boolean;
  running: boolean;
  logUri?: string;
}

export interface CloudWorkerStatus {
  configured: boolean;
  projectId: string;
  region: string;
  schedulerJobName: string;
  runJobName: string;
  schedulerState: 'ENABLED' | 'PAUSED' | 'DISABLED' | 'UNKNOWN';
  scheduleInterval: string;
  timeZone: string;
  nextRunTime: string | null;
  lastRunTime: string | null;
  latestExecution: CloudWorkerExecution | null;
  recentExecutions: CloudWorkerExecution[];
  errorMessage?: string;
}

let cachedKeyB64: string | null = null;
let cachedAuthClientPromise: ReturnType<GoogleAuth['getClient']> | null = null;

function getGoogleClient() {
  const keyB64 = process.env.GCP_SERVICE_ACCOUNT_KEY;
  if (!keyB64) {
    return null;
  }

  if (cachedKeyB64 === keyB64 && cachedAuthClientPromise) {
    return cachedAuthClientPromise;
  }

  try {
    const credentials = JSON.parse(Buffer.from(keyB64, 'base64').toString('utf8'));
    const auth = new GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    });
    cachedKeyB64 = keyB64;
    cachedAuthClientPromise = auth.getClient();
    return cachedAuthClientPromise;
  } catch (err) {
    console.error('[gcp-client] Error parsing GCP_SERVICE_ACCOUNT_KEY:', err);
    return null;
  }
}

export async function getCloudWorkerStatus(): Promise<CloudWorkerStatus> {
  const projectId = process.env.GCP_PROJECT_ID || 'rupay-order-worker-prod-final';
  const region = process.env.GCP_REGION || 'asia-south1';
  const schedulerJobName = process.env.GCP_SCHEDULER_JOB || 'rupay-order-worker-hourly';
  const runJobName = process.env.GCP_RUN_JOB || 'rupay-order-worker';

  const clientPromise = getGoogleClient();
  if (!clientPromise) {
    return {
      configured: false,
      projectId,
      region,
      schedulerJobName,
      runJobName,
      schedulerState: 'UNKNOWN',
      scheduleInterval: 'every 1 hours',
      timeZone: 'Asia/Kolkata',
      nextRunTime: null,
      lastRunTime: null,
      latestExecution: null,
      recentExecutions: [],
      errorMessage: 'GCP_SERVICE_ACCOUNT_KEY is not configured on this environment.',
    };
  }

  const client = await clientPromise;

  let schedulerState: CloudWorkerStatus['schedulerState'] = 'UNKNOWN';
  let scheduleInterval = 'every 1 hours';
  let timeZone = 'Asia/Kolkata';
  let nextRunTime: string | null = null;
  let lastRunTime: string | null = null;
  let errorMessage: string | undefined;

  const schedulerUrl = `https://cloudscheduler.googleapis.com/v1/projects/${projectId}/locations/${region}/jobs/${schedulerJobName}`;
  const runUrl = `https://${region}-run.googleapis.com/v2/projects/${projectId}/locations/${region}/jobs/${runJobName}/executions?pageSize=5`;

  const [schedulerResult, executionsResult] = await Promise.allSettled([
    client.request<{
      state?: string;
      schedule?: string;
      timeZone?: string;
      scheduleTime?: string;
      lastAttemptTime?: string;
    }>({ url: schedulerUrl, timeout: GCP_TIMEOUT_MS }),
    client.request<{
      executions?: Array<{
        name: string;
        uid?: string;
        startTime?: string;
        completionTime?: string;
        succeededCount?: number;
        failedCount?: number;
        logUri?: string;
      }>;
    }>({ url: runUrl, timeout: GCP_TIMEOUT_MS }),
  ]);

  if (schedulerResult.status === 'fulfilled') {
    const res = schedulerResult.value;
    if (res.data) {
      schedulerState = (res.data.state as CloudWorkerStatus['schedulerState']) || 'UNKNOWN';
      scheduleInterval = res.data.schedule || 'every 1 hours';
      timeZone = res.data.timeZone || 'Asia/Kolkata';
      nextRunTime = res.data.scheduleTime || null;
      lastRunTime = res.data.lastAttemptTime || null;
    }
  } else {
    console.error('[gcp-client] Error fetching scheduler status:', schedulerResult.reason);
    errorMessage =
      schedulerResult.reason instanceof Error
        ? schedulerResult.reason.message
        : String(schedulerResult.reason);
  }

  const executions: CloudWorkerExecution[] = [];
  if (executionsResult.status === 'fulfilled') {
    const res = executionsResult.value;
    if (res.data?.executions) {
      for (const item of res.data.executions) {
        const shortName = item.name.split('/').pop() || item.name;
        const running = !item.completionTime;
        const succeeded = Boolean(item.succeededCount && item.succeededCount > 0);
        executions.push({
          name: shortName,
          uid: item.uid,
          startTime: item.startTime,
          completionTime: item.completionTime,
          running,
          succeeded,
          logUri: item.logUri,
        });
      }
    }
  } else {
    console.error('[gcp-client] Error fetching Cloud Run executions:', executionsResult.reason);
  }

  return {
    configured: true,
    projectId,
    region,
    schedulerJobName,
    runJobName,
    schedulerState,
    scheduleInterval,
    timeZone,
    nextRunTime,
    lastRunTime,
    latestExecution: executions[0] || null,
    recentExecutions: executions,
    errorMessage,
  };
}

export async function setCloudSchedulerState(state: 'enable' | 'disable'): Promise<{ success: boolean; state: string }> {
  const projectId = process.env.GCP_PROJECT_ID || 'rupay-order-worker-prod-final';
  const region = process.env.GCP_REGION || 'asia-south1';
  const schedulerJobName = process.env.GCP_SCHEDULER_JOB || 'rupay-order-worker-hourly';

  const clientPromise = getGoogleClient();
  if (!clientPromise) {
    throw new Error('GCP_SERVICE_ACCOUNT_KEY is not configured');
  }

  const client = await clientPromise;
  const action = state === 'enable' ? 'resume' : 'pause';
  const url = `https://cloudscheduler.googleapis.com/v1/projects/${projectId}/locations/${region}/jobs/${schedulerJobName}:${action}`;

  const res = await client.request<{ state?: string }>({
    url,
    method: 'POST',
    timeout: GCP_TIMEOUT_MS,
  });

  return {
    success: true,
    state: res.data?.state || (state === 'enable' ? 'ENABLED' : 'PAUSED'),
  };
}

export async function triggerCloudRunJob(): Promise<{ success: boolean; executionName?: string }> {
  const projectId = process.env.GCP_PROJECT_ID || 'rupay-order-worker-prod-final';
  const region = process.env.GCP_REGION || 'asia-south1';
  const runJobName = process.env.GCP_RUN_JOB || 'rupay-order-worker';

  const clientPromise = getGoogleClient();
  if (!clientPromise) {
    throw new Error('GCP_SERVICE_ACCOUNT_KEY is not configured');
  }

  const client = await clientPromise;
  const url = `https://${region}-run.googleapis.com/v2/projects/${projectId}/locations/${region}/jobs/${runJobName}:run`;

  const res = await client.request<{
    name?: string;
    metadata?: { name?: string };
    response?: { name?: string };
  }>({
    url,
    method: 'POST',
    timeout: GCP_TIMEOUT_MS,
  });

  const fullPath = res.data?.name || res.data?.response?.name || '';
  const executionName = fullPath.split('/').pop() || 'Execution triggered';

  return {
    success: true,
    executionName,
  };
}
