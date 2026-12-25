import { CASCADE_TRIGGERS } from './alert-cascade';
import { UserPushService } from './user-push.service';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AppNotification,
  AppNotificationDocument,
  NotificationCategory,
} from './schemas/app-notification.schema';
import {
  AppNotificationResponseDto,
  NotificationPreferencesDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification-response.dto';
import {
  User,
  UserDocument,
  UserRole,
  UserStatus,
} from '../core/users/schemas/user.schema';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferencesDto = {
  push: true,
  email: true,
  sms: false,
  whatsapp: true,
  appointments: true,
  results: true,
  sharing: true,
  medications: true,
  family: true,
  marketing: false,
  hideSensitiveOnLockScreen: true,
  medicationRemindersOnDevice: false,
};

@Injectable()
export class AppNotificationsService {
  constructor(
    @InjectModel(AppNotification.name)
    private readonly notificationModel: Model<AppNotificationDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    // Pushes alerts that start the cascade. Optional for hand-built test modules.
    @Optional() private readonly push?: UserPushService,
  ) {}

  /** U11 feed; `category` is the filter tab (omit for All). */
  async list(
    userId: string,
    category?: NotificationCategory,
  ): Promise<AppNotificationResponseDto[]> {
    const notifications = await this.notificationModel
      .find({
        userId: new Types.ObjectId(userId),
        ...(category && { category }),
      })
      .sort({ occurredAt: -1 })
      .limit(50)
      .exec();
    return notifications.map((n) => this.toResponse(n));
  }

  async markRead(userId: string, id: string): Promise<AppNotificationResponseDto> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Notification not found');
    const notification = await this.notificationModel.findOneAndUpdate(
      { _id: id, userId: new Types.ObjectId(userId) },
      { read: true },
      { new: true },
    );
    if (!notification) throw new NotFoundException('Notification not found');
    return this.toResponse(notification);
  }

  async markAllRead(userId: string): Promise<AppNotificationResponseDto[]> {
    await this.notificationModel.updateMany(
      { userId: new Types.ObjectId(userId), read: false },
      { read: true },
    );
    return this.list(userId);
  }

  /** Read somewhere else, e.g. in the chat a notice was about. */
  async markTriggersRead(userId: string, triggers: string[]): Promise<void> {
    await this.notificationModel.updateMany(
      {
        userId: new Types.ObjectId(userId),
        trigger: { $in: triggers },
        read: false,
      },
      { read: true },
    );
  }

  async getPreferences(userId: string): Promise<NotificationPreferencesDto> {
    const user = await this.userModel
      .findById(userId)
      .select('notificationPrefs')
      .lean()
      .exec();
    return withDefaults(user?.notificationPrefs);
  }

  /** Partial update: only the switches sent change. */
  async updatePreferences(
    userId: string,
    patch: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferencesDto> {
    const current = await this.getPreferences(userId);
    const next = { ...current, ...stripUndefined(patch) };
    await this.userModel.updateOne(
      { _id: userId },
      { $set: { notificationPrefs: next } },
    );
    return next;
  }

  /** Called by other services (appointments, records, sharing, family) to create in-app notifications. */
  async create(
    userId: string,
    data: {
      trigger: string;
      category?: NotificationCategory;
      title: string;
      message: string;
      lockScreenText: string;
      actionLabel?: string;
      actionRoute: string;
      actionParams?: Record<string, string>;
    },
  ): Promise<void> {
    const n = await this.notificationModel.create({
      userId: new Types.ObjectId(userId),
      ...data,
      category: data.category ?? 'general',
      actionLabel: data.actionLabel ?? 'View',
    });
    // Alerts with no delivery of their own: push now, WhatsApp then SMS if unread.
    if (CASCADE_TRIGGERS.has(data.trigger)) await this.startCascade(n, data);
  }

  private async startCascade(
    n: AppNotificationDocument,
    data: { title: string; lockScreenText: string; actionRoute: string; actionParams?: Record<string, string> },
  ): Promise<void> {
    try {
      const user = await this.userModel.findById(n.userId).select('notificationPrefs').lean().exec();
      const prefs = withDefaults(user?.notificationPrefs);
      let devices = 0;
      if (prefs.push && this.push) {
        const res = await this.push.send(n.userId.toString(), {
          // The lock screen shows only the neutral line unless the person allowed more.
          title: prefs.hideSensitiveOnLockScreen ? 'AYUVA' : data.title,
          body: data.lockScreenText,
          data: {
            type: 'app_notification',
            notificationId: n.id,
            route: data.actionRoute,
            ...(data.actionParams ?? {}),
          },
        });
        devices = res.devices;
      }
      n.delivery = { cascade: true, pushedAt: new Date(), pushDevices: devices };
      n.markModified('delivery');
      await n.save();
    } catch {
      // The in-app alert is already saved; the cascade is best effort.
    }
  }

  /** Fans one in-app notification out to every active admin (e.g. a partner awaiting verification). */
  async notifyAdmins(data: Parameters<AppNotificationsService['create']>[1]): Promise<void> {
    const admins = await this.userModel
      .find({ role: UserRole.ADMIN, status: UserStatus.ACTIVE })
      .select('_id')
      .lean()
      .exec();
    if (!admins.length) return;
    await this.notificationModel.insertMany(
      admins.map((a) => ({
        userId: a._id,
        ...data,
        category: data.category ?? 'general',
        actionLabel: data.actionLabel ?? 'View',
      })),
    );
  }

  private toResponse(n: AppNotificationDocument): AppNotificationResponseDto {
    return {
      id: n.id,
      trigger: n.trigger,
      category: n.category ?? 'general',
      title: n.title,
      message: n.message,
      lockScreenText: n.lockScreenText,
      actionLabel: n.actionLabel,
      actionRoute: n.actionRoute,
      actionParams: n.actionParams,
      occurredAt: (n.occurredAt ?? new Date()).toISOString(),
      read: n.read,
    };
  }
}

export function withDefaults(
  stored?: Partial<NotificationPreferencesDto> | null,
): NotificationPreferencesDto {
  return { ...DEFAULT_NOTIFICATION_PREFS, ...stripUndefined(stored ?? {}) };
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined && v !== null),
  ) as Partial<T>;
}
