"use client";

import {
    useActionState,
    useEffect,
    useId,
    useRef,
    useState,
    useTransition,
    type ChangeEvent,
} from "react";
import Image from "next/image";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockDialog } from "@/components/paddock/paddock-dialog";
import { paddockPresenceVar } from "@/components/paddock/paddock-presence";
import {
    removeProfilePicture,
    uploadProfilePicture,
    type RemoveProfilePictureResult,
    type UploadProfilePictureResult,
} from "@/features/profile/actions/upload-image";
import {
    findPictureProblem,
    PICTURE_MAX_BYTES,
    PICTURE_NOT_AN_IMAGE,
} from "@/features/profile/lib/picture-rules";
import { SAFE_TO_RETRY, settleAction } from "@/features/pwa/lib/action-failure";
import { cn } from "@/lib/cn";
import { toMegabytes } from "@/lib/upload-rules";

import { ProfileNotice, ProfileSection } from "./profile-section";

export interface ProfilePictureProps {
    initialImageUrl?: string | null;
    initials: string;
    /** Colours the initials in the person's own hue. Optional for older callers. */
    userId?: string;
}

export function ProfilePicture({
    initialImageUrl,
    initials,
    userId,
}: ProfilePictureProps) {
    /** The picture on the account now; `previewUrl` is a chosen, unsaved one. */
    const [savedUrl, setSavedUrl] = useState(initialImageUrl ?? null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    /** Why the browser refused the chosen file; it was never sent. */
    const [fileError, setFileError] = useState<string | null>(null);
    const [removeState, setRemoveState] =
        useState<RemoveProfilePictureResult | null>(null);
    const [uploadState, uploadAction, isUploading] = useActionState(
        async (
            previous: UploadProfilePictureResult | null,
            formData: FormData,
        ) => {
            const result = await settleAction(
                uploadProfilePicture(previous, formData),
                {
                    name: "[profile] upload picture",
                    outcome: "the picture was not uploaded",
                    check: SAFE_TO_RETRY,
                    extra: { code: "CALL_FAILED" },
                },
            );
            // React has emptied the file input either way, so the preview goes
            // too: the saved picture shows, new after a success.
            setPreviewUrl(null);
            setRemoveState(null);
            if (result.success) setSavedUrl(result.data.imageUrl);
            return result;
        },
        null,
    );
    const [isRemoving, startRemoving] = useTransition();
    const [confirmOpen, setConfirmOpen] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const fileInputId = useId();
    const hintId = useId();

    useEffect(() => {
        if (!previewUrl) return;
        return () => URL.revokeObjectURL(previewUrl);
    }, [previewUrl]);

    const refuseFile = (error: string) => {
        setPreviewUrl(null);
        setFileError(error);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
        // Undefined when the person emptied the choice again.
        const file = e.target.files?.[0];
        const problem = file ? findPictureProblem(file) : null;
        if (problem) {
            refuseFile(problem.error);
            return;
        }
        setFileError(null);
        setPreviewUrl(file ? URL.createObjectURL(file) : null);
    };

    const closeConfirm = () => {
        if (isRemoving) return;
        setConfirmOpen(false);
        setRemoveState(null);
    };

    const handleRemove = () => {
        setRemoveState(null);
        startRemoving(async () => {
            const result = await settleAction(removeProfilePicture(), {
                name: "[profile] remove picture",
                outcome: "the picture was not removed",
                check: SAFE_TO_RETRY,
                extra: { code: "CALL_FAILED" },
            });
            setRemoveState(result);
            if (!result.success) return;
            setFileError(null);
            setSavedUrl(null);
            setPreviewUrl(null);
            if (fileInputRef.current) fileInputRef.current.value = "";
            setConfirmOpen(false);
        });
    };

    const displayUrl = previewUrl ?? savedUrl;
    const isBlobUrl = displayUrl?.startsWith("blob:");
    const showImage = Boolean(displayUrl);

    return (
        <ProfileSection
            serif="Profile"
            heavy="picture"
            description="Upload a new profile picture or remove the existing one."
        >
            <div className="flex flex-wrap items-center gap-7">
                <span
                    role="img"
                    aria-label={
                        showImage
                            ? "Your profile picture"
                            : `Your avatar, initials ${initials}`
                    }
                    style={
                        userId
                            ? { backgroundColor: paddockPresenceVar(userId) }
                            : undefined
                    }
                    className={cn(
                        "paddock-heavy relative flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-full text-[2.75rem]",
                        userId
                            ? "text-paddock-on-fill"
                            : "bg-paddock-inverse text-paddock-on-inverse",
                    )}
                >
                    {showImage && displayUrl ? (
                        <Image
                            src={displayUrl}
                            alt=""
                            fill
                            sizes="128px"
                            className="object-cover"
                            unoptimized={isBlobUrl}
                            onError={
                                isBlobUrl
                                    ? () => refuseFile(PICTURE_NOT_AN_IMAGE)
                                    : undefined
                            }
                        />
                    ) : (
                        <span aria-hidden="true">{initials}</span>
                    )}
                </span>

                <div className="flex min-w-0 flex-[1_1_16.25rem] flex-col gap-3.5">
                    {fileError && (
                        <ProfileNotice intent="danger">
                            {fileError}
                        </ProfileNotice>
                    )}
                    {/* Gone while uploading, so a repeat is announced again. */}
                    {!fileError &&
                        !isUploading &&
                        uploadState?.error &&
                        !removeState?.success && (
                            <ProfileNotice intent="danger">
                                {uploadState.error}
                            </ProfileNotice>
                        )}
                    {!fileError &&
                        !isUploading &&
                        uploadState?.success &&
                        !removeState?.success && (
                            <ProfileNotice intent="success">
                                {uploadState.data?.message}
                            </ProfileNotice>
                        )}
                    {!fileError && removeState?.success && (
                        <ProfileNotice intent="success">
                            {removeState.data?.message}
                        </ProfileNotice>
                    )}

                    <div className="flex flex-wrap items-end gap-2.5">
                        <form
                            action={uploadAction}
                            className="flex min-w-0 flex-[1_1_16rem] flex-col gap-2.5"
                        >
                            <label
                                htmlFor={fileInputId}
                                className="text-sm font-semibold text-paddock-ink"
                            >
                                Choose an image
                            </label>
                            <input
                                id={fileInputId}
                                type="file"
                                name="file"
                                accept="image/jpeg,image/png,image/webp"
                                ref={fileInputRef}
                                onChange={handleFileChange}
                                aria-describedby={hintId}
                                className={cn(
                                    "block w-full min-w-0 cursor-pointer text-sm font-medium text-paddock-subtle",
                                    "file:mr-3 file:h-11 file:cursor-pointer file:rounded-paddock file:border-[1.5px] file:border-solid file:border-paddock-ink",
                                    "file:bg-transparent file:px-4 file:text-sm file:font-semibold file:text-paddock-ink hover:file:bg-paddock-ink/8",
                                )}
                            />
                            <div>
                                <PaddockButton
                                    type="submit"
                                    size="sm"
                                    pending={isUploading}
                                >
                                    {isUploading ? "Uploading..." : "Upload"}
                                </PaddockButton>
                            </div>
                        </form>

                        {savedUrl && (
                            <PaddockButton
                                variant="outline"
                                voice="plain"
                                size="sm"
                                onClick={() => {
                                    setRemoveState(null);
                                    setConfirmOpen(true);
                                }}
                                className="border-paddock-danger text-paddock-danger"
                            >
                                Remove
                            </PaddockButton>
                        )}
                    </div>
                    <p
                        id={hintId}
                        className="m-0 text-[0.78125rem] text-paddock-subtle"
                    >
                        Allowed formats: JPEG, PNG, WebP. Max size:{" "}
                        {toMegabytes(PICTURE_MAX_BYTES)}MB.
                    </p>
                </div>
            </div>

            {/* Stays mounted so focus can return to the trigger on close. */}
            <PaddockDialog
                open={confirmOpen}
                onClose={closeConfirm}
                titleSerif="Remove"
                titleHeavy="picture"
                className="w-[30rem]"
                footer={
                    <>
                        <PaddockButton
                            variant="outline"
                            voice="plain"
                            onClick={closeConfirm}
                            disabled={isRemoving}
                        >
                            Cancel
                        </PaddockButton>
                        <PaddockButton
                            variant="danger"
                            voice="plain"
                            onClick={handleRemove}
                            pending={isRemoving}
                        >
                            {isRemoving ? "Removing..." : "Remove picture"}
                        </PaddockButton>
                    </>
                }
            >
                <div className="flex flex-col gap-4">
                    <p className="m-0 text-base">
                        Remove your profile picture? Your initials will show in
                        its place everywhere, and the uploaded image is deleted.
                    </p>
                    {removeState?.error ? (
                        <p
                            role="alert"
                            className="m-0 text-sm font-semibold text-paddock-danger"
                        >
                            {removeState.error}
                        </p>
                    ) : null}
                </div>
            </PaddockDialog>
        </ProfileSection>
    );
}
