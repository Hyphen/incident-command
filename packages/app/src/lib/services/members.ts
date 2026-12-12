import {
	createId,
	createSecret,
	hashPassword,
	sha256,
	verifyPassword,
} from "../crypto";
import {
	type AcceptInviteInput,
	acceptInviteSchema,
	type CreateInviteInput,
	type CreateMemberInput,
	createInviteSchema,
	createMemberSchema,
	loginSchema,
	type UpdateMemberInput,
	updateMemberSchema,
} from "../domain/schemas";
import type {
	Actor,
	Invite,
	Member,
	PublicInvite,
	PublicMember,
} from "../domain/types";
import {
	AppError,
	ConflictError,
	ForbiddenError,
	NotFoundError,
	ValidationError,
} from "../errors";
import {
	authorRef,
	iso,
	parse,
	requirePermission,
	type ServiceContext,
} from "./context";
import type { OAuthService } from "./oauth";
import type { SessionService } from "./sessions";

/** The number of days that an invite link stays valid. */
export const INVITE_TTL_DAYS = 7;
const INVITE_TTL_MS = INVITE_TTL_DAYS * 86_400_000;

export function toPublicMember(member: Member): PublicMember {
	const {
		passwordHash: _passwordHash,
		twoFactor: _twoFactor,
		revision: _revision,
		...rest
	} = member;
	return {
		...rest,
		twoFactorEnabled: member.twoFactor?.enabledAt !== undefined,
	};
}

export function toPublicInvite(invite: Invite): PublicInvite {
	const { tokenHash: _tokenHash, ...rest } = invite;
	return rest;
}

/** The portal path where a person uses an invite token to create an account. */
export function invitePath(token: string): string {
	return `/manage/invite?token=${token}`;
}

export function memberActor(member: Member | PublicMember): Actor {
	return {
		type: "member",
		id: member.id,
		name: member.name,
		role: member.role,
	};
}

export class MemberService {
	private readonly ctx: ServiceContext;
	private readonly sessions: SessionService;
	private readonly oauth: OAuthService;

	constructor(
		ctx: ServiceContext,
		sessions: SessionService,
		oauth: OAuthService,
	) {
		this.ctx = ctx;
		this.sessions = sessions;
		this.oauth = oauth;
	}

	async count(): Promise<number> {
		return this.ctx.store.count("members");
	}

	async list(actor: Actor): Promise<PublicMember[]> {
		requirePermission(actor, "members.read");
		const members = await this.ctx.store.find("members", {
			sort: [{ field: "createdAt" }],
		});
		return members.map(toPublicMember);
	}

	async get(id: string): Promise<PublicMember | undefined> {
		const member = await this.ctx.store.get("members", id);
		return member ? toPublicMember(member) : undefined;
	}

	/**
	 * Creates a one-time invite for a new member. The plaintext token is only
	 * returned here. A new invite replaces the open invite for the same email.
	 */
	async invite(
		actor: Actor,
		input: CreateInviteInput,
	): Promise<{ token: string; invite: PublicInvite }> {
		requirePermission(actor, "members.manage");
		const data = parse(createInviteSchema, input);
		await this.assertEmailAvailable(data.email);
		await this.ctx.store.deleteMany("invites", {
			where: [{ field: "email", op: "eq", value: data.email }],
		});
		const now = this.ctx.now();
		const token = createSecret(32);
		const invite: Invite = {
			id: createId("inv"),
			email: data.email,
			role: data.role ?? "editor",
			tokenHash: sha256(token),
			invitedBy: authorRef(actor),
			expiresAt: iso(new Date(now.getTime() + INVITE_TTL_MS)),
			createdAt: iso(now),
		};
		await this.ctx.store.insert("invites", invite);
		return { token, invite: toPublicInvite(invite) };
	}

	async listInvites(actor: Actor): Promise<PublicInvite[]> {
		requirePermission(actor, "members.read");
		const invites = await this.ctx.store.find("invites", {
			sort: [{ field: "createdAt", direction: "desc" }],
		});
		return invites.map(toPublicInvite);
	}

	async revokeInvite(actor: Actor, id: string): Promise<void> {
		requirePermission(actor, "members.manage");
		if (!(await this.ctx.store.delete("invites", id))) {
			throw new NotFoundError("Invite", id);
		}
	}

	/**
	 * Replaces the token of an open invite and returns the new plaintext token.
	 * The previous link stops working. The email, role and expiry stay the same.
	 */
	async renewInvite(
		actor: Actor,
		id: string,
	): Promise<{ token: string; invite: PublicInvite }> {
		requirePermission(actor, "members.manage");
		const invite = await this.ctx.store.get("invites", id, {
			consistent: true,
		});
		if (!invite) {
			throw new NotFoundError("Invite", id);
		}
		const token = createSecret(32);
		const renewed = await this.ctx.store.update(
			"invites",
			{ ...invite, tokenHash: sha256(token) },
			{ where: [{ field: "expiresAt", op: "gt", value: iso(this.ctx.now()) }] },
		);
		if (!renewed) {
			throw new AppError(
				"not_found",
				"This invite expired or was used. Invite the email again.",
			);
		}
		return { token, invite: toPublicInvite(renewed) };
	}

	/** The open invite for a token. Resolves `undefined` for unknown or expired tokens. */
	async findInvite(token: string): Promise<PublicInvite | undefined> {
		const invite = await this.openInvite(token);
		return invite ? toPublicInvite(invite) : undefined;
	}

	/**
	 * Creates the member account for an invite, then removes the invite. The
	 * unique member email makes sure that each link creates one account only.
	 */
	async acceptInvite(
		token: string,
		input: AcceptInviteInput,
	): Promise<PublicMember> {
		const data = parse(acceptInviteSchema, input);
		const invite = await this.openInvite(token);
		if (!invite) {
			throw new AppError(
				"not_found",
				"This invite link is not valid. Ask an admin for a new invite.",
			);
		}
		const member = await this.insert({
			email: invite.email,
			name: data.name,
			role: invite.role,
			password: data.password,
		});
		await this.ctx.store.delete("invites", invite.id);
		return member;
	}

	/**
	 * Creates the first admin while the member collection is empty.
	 * When a setup token is set, the token must match.
	 */
	async setup(
		input: Omit<CreateMemberInput, "role">,
		token?: string,
	): Promise<PublicMember> {
		const expected = this.ctx.config.setupToken;
		if (expected && token !== expected) {
			throw new ForbiddenError("Invalid setup token");
		}
		const member = await this.build({ ...input, role: "admin" });
		try {
			await this.ctx.store.insertIfEmpty("members", member);
		} catch (error) {
			if (error instanceof ConflictError) {
				throw new ConflictError("Setup has already been completed");
			}
			throw error;
		}
		return toPublicMember(member);
	}

	async update(
		actor: Actor,
		id: string,
		input: UpdateMemberInput,
	): Promise<PublicMember> {
		requirePermission(actor, "members.manage");
		const patch = parse(updateMemberSchema, input);
		const current = await this.load(id);
		if (patch.role && patch.role !== "admin" && current.role === "admin") {
			await this.assertNotLastAdmin();
		}
		if (patch.email && patch.email !== current.email) {
			await this.assertEmailAvailable(patch.email);
		}
		const passwordHash = patch.password
			? await hashPassword(patch.password)
			: undefined;
		const next = await this.save(id, (member) => ({
			email: patch.email ?? member.email,
			name: patch.name ?? member.name,
			role: patch.role ?? member.role,
			passwordHash: passwordHash ?? member.passwordHash,
		}));
		if (patch.password) {
			await this.sessions.destroyForMember(id);
			await this.oauth.disconnectMember(id);
		} else {
			// The cached sessions hold the old name, email and role.
			await this.sessions.invalidate();
		}
		return toPublicMember(next);
	}

	/** Lets any member change their own password after confirming the current one. */
	async changePassword(
		actor: Actor,
		currentPassword: string,
		newPassword: string,
	): Promise<void> {
		const member = await this.load(actor.id);
		if (!(await verifyPassword(currentPassword, member.passwordHash))) {
			throw new ValidationError("Current password is incorrect");
		}
		parse(updateMemberSchema, { password: newPassword });
		const passwordHash = await hashPassword(newPassword);
		await this.save(member.id, () => ({ passwordHash }));
		await this.sessions.destroyForMember(member.id);
		await this.oauth.disconnectMember(member.id);
	}

	async delete(actor: Actor, id: string): Promise<void> {
		requirePermission(actor, "members.manage");
		const member = await this.load(id);
		if (member.role === "admin") {
			await this.assertNotLastAdmin();
		}
		await this.ctx.store.delete("members", id);
		await this.sessions.destroyForMember(id);
		await this.oauth.disconnectMember(id);
	}

	/** Verifies credentials. Resolves `undefined` for unknown emails or bad passwords. */
	async authenticate(input: {
		email: string;
		password: string;
	}): Promise<PublicMember | undefined> {
		const result = loginSchema.safeParse(input);
		if (!result.success) {
			return undefined;
		}
		const [member] = await this.ctx.store.find("members", {
			where: [{ field: "email", op: "eq", value: result.data.email }],
			limit: 1,
		});
		if (
			!member ||
			!(await verifyPassword(result.data.password, member.passwordHash))
		) {
			return undefined;
		}
		const next = await this.save(member.id, () => ({
			lastLoginAt: iso(this.ctx.now()),
		}));
		return toPublicMember(next);
	}

	private async insert(input: CreateMemberInput): Promise<PublicMember> {
		const member = await this.build(input);
		await this.ctx.store.insert("members", member);
		return toPublicMember(member);
	}

	/** Builds a member row. The caller stores the row. */
	private async build(input: CreateMemberInput): Promise<Member> {
		const data = parse(createMemberSchema, input);
		await this.assertEmailAvailable(data.email);
		const now = iso(this.ctx.now());
		return {
			id: createId("mem"),
			email: data.email,
			name: data.name,
			role: data.role,
			passwordHash: await hashPassword(data.password),
			revision: 1,
			createdAt: now,
			updatedAt: now,
		};
	}

	private async openInvite(token: string): Promise<Invite | undefined> {
		const [invite] = await this.ctx.store.find("invites", {
			where: [
				{ field: "tokenHash", op: "eq", value: sha256(token) },
				{ field: "expiresAt", op: "gt", value: iso(this.ctx.now()) },
			],
			limit: 1,
		});
		return invite;
	}

	/**
	 * Saves a member when the stored revision still matches the read.
	 * A lost race reads the member again and applies the same change.
	 */
	private async save(
		id: string,
		patch: (member: Member) => Partial<Member>,
	): Promise<Member> {
		for (let attempt = 0; attempt < 5; attempt++) {
			const member = await this.load(id);
			const next: Member = {
				...member,
				...patch(member),
				id: member.id,
				revision: (member.revision ?? 0) + 1,
				updatedAt: iso(this.ctx.now()),
			};
			const saved = await this.ctx.store.update("members", next, {
				where: [
					{ field: "revision", op: "eq", value: member.revision ?? null },
				],
			});
			if (saved) {
				return saved;
			}
		}
		throw new ConflictError("That change conflicts with the current data.");
	}

	private async load(id: string): Promise<Member> {
		const member = await this.ctx.store.get("members", id, {
			consistent: true,
		});
		if (!member) {
			throw new NotFoundError("Member", id);
		}
		return member;
	}

	private async assertEmailAvailable(email: string): Promise<void> {
		const count = await this.ctx.store.count("members", {
			where: [{ field: "email", op: "eq", value: email }],
		});
		if (count > 0) {
			throw new ConflictError("A member with that email already exists");
		}
	}

	private async assertNotLastAdmin(): Promise<void> {
		const admins = await this.ctx.store.count("members", {
			where: [{ field: "role", op: "eq", value: "admin" }],
		});
		if (admins <= 1) {
			throw new ConflictError("You cannot remove the last admin");
		}
	}
}
