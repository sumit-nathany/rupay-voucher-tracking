import { getUserProfileAction } from '@/actions/profile';
import { getReminderSettingsOverviewAction } from '@/actions/reminders';
import { ContentStage } from '@/components/layout/content-stage';
import { PageHeader } from '@/components/layout/page-header';
import { ErrorPanel } from '@/components/dashboard/error-panel';
import { ProfileView } from '@/components/profile/profile-view';
import { ReminderSettingsSection } from '@/components/profile/reminder-settings';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const [result, reminderOverview] = await Promise.all([
    getUserProfileAction(),
    getReminderSettingsOverviewAction().catch((err) => {
      console.error('[profile] reminder overview load failed:', err);
      return null;
    }),
  ]);

  if (!result.ok || !result.data) {
    return (
      <ContentStage className="max-w-4xl">
        <PageHeader
          eyebrow="Account & Access"
          title="Profile & settings"
          description="Manage your account and reminders in one place."
        />
        <ErrorPanel message={result.error ?? 'Could not load your profile details.'} />
      </ContentStage>
    );
  }

  return (
    <ContentStage className="max-w-4xl space-y-6 sm:space-y-8 lg:p-8">
      <PageHeader
        eyebrow="Account & Access"
        title="Profile & settings"
        description="Manage your account and reminders in one place."
      />
      <ProfileView initialData={result.data} />
      {reminderOverview && (
        <div id="reminders">
          <ReminderSettingsSection initial={reminderOverview} />
        </div>
      )}
    </ContentStage>
  );
}
