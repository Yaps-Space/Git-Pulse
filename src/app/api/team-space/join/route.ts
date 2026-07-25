import { getServerSession } from "next-auth"
import { authOptions } from "@/shared/lib/auth"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/shared/lib/firebase"
import { collection, query, where, getDocs, addDoc, updateDoc, serverTimestamp, DocumentData } from "firebase/firestore"

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { inviteCode } = await req.json()
  if (!inviteCode) return NextResponse.json({ error: "Missing invite code" }, { status: 400 })

  try {
    const tsSnap = await getDocs(
      query(collection(db, "teamSpaces"), where("inviteCode", "==", inviteCode))
    )
    if (tsSnap.empty) return NextResponse.json({ error: "Kode undangan tidak valid" }, { status: 404 })

    const classId   = tsSnap.docs[0].id
    const userLogin = session.user.username?.toLowerCase() ?? null

    /** Cek sudah join by userId */
    const alreadyJoined = await getDocs(
      query(
        collection(db, "memberships"),
        where("classId", "==", classId),
        where("userId",  "==", session.user.id)
      )
    )
    if (!alreadyJoined.empty) {
      return NextResponse.json({ error: "Kamu sudah terdaftar di Team Space ini" }, { status: 400 })
    }

    /**
     * Cari slot membership yang disiapkan owner saat create (userId masih null).
     * Matching userLogin dilakukan case-insensitive di JS karena Firestore
     * tidak bisa query case-insensitive, dan login GitHub yang di-import
     * bisa tersimpan dengan casing berbeda dari session.user.username.
     */
    if (userLogin) {
      const unclaimedSnap = await getDocs(
        query(
          collection(db, "memberships"),
          where("classId", "==", classId),
          where("userId",  "==", null)
        )
      )

      const preDoc = unclaimedSnap.docs.find(d => {
        const data = d.data() as DocumentData
        return (data.userLogin as string | null)?.toLowerCase() === userLogin
      })

      if (preDoc) {
        /** Claim slot yang sudah disiapkan owner */
        await updateDoc(preDoc.ref, {
          userId:       session.user.id,
          userName:     session.user.name ?? userLogin,
          userImage:    session.user.image ?? null,
          joinedAt:     serverTimestamp(),
          memberStatus: "pending",
        })
        return NextResponse.json({ classId })
      }
    }

    /** Tidak ada slot — join sebagai outsider */
    await addDoc(collection(db, "memberships"), {
      classId,
      userId:       session.user.id,
      userName:     session.user.name ?? userLogin ?? "Unknown",
      displayName:  null,
      userLogin,
      userImage:    session.user.image ?? null,
      role:         "contributor",
      joinedAt:     serverTimestamp(),
      memberStatus: "pending",
      isOutsider:   true,
    })

    return NextResponse.json({ classId })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Failed to join" }, { status: 500 })
  }
}