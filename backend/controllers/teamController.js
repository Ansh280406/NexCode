const crypto = require('crypto');
const mongoose = require('mongoose');

const Snapshot = require('../models/Snapshot');
const Team = require('../models/Team');
const HttpError = require('../utils/httpError');

const TEAM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TEAM_CODE_LENGTH = 6;
const MAX_CODE_ATTEMPTS = 10;

function generateTeamCode() {
  let code = '';
  for (let index = 0; index < TEAM_CODE_LENGTH; index += 1) {
    code += TEAM_CODE_ALPHABET[
      crypto.randomInt(0, TEAM_CODE_ALPHABET.length)
    ];
  }
  return code;
}

function normalizeTeamName(name) {
  const normalized = typeof name === 'string' ? name.trim() : '';
  if (normalized.length < 2 || normalized.length > 100) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Team name must be between 2 and 100 characters'
    );
  }
  return normalized;
}

function normalizeTeamCode(teamCode) {
  const normalized =
    typeof teamCode === 'string' ? teamCode.trim().toUpperCase() : '';
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(normalized)) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'A valid 6-character team code is required'
    );
  }
  return normalized;
}

function assertObjectId(value, label) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} is invalid`);
  }
}

async function createTeam(req, res, next) {
  try {
    const name = normalizeTeamName(req.body?.name);

    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      const teamCode = generateTeamCode();
      try {
        const team = await Team.create({
          name,
          teamCode,
          owner: req.user._id,
          members: [req.user._id]
        });
        await team.populate('members', '_id email displayName');

        return res.status(201).json({ team });
      } catch (error) {
        const duplicateCode =
          error?.code === 11000 &&
          (error?.keyPattern?.teamCode || error?.keyPattern?.roomCode);
        if (!duplicateCode) throw error;
      }
    }

    throw new HttpError(
      503,
      'TEAM_CODE_UNAVAILABLE',
      'Unable to generate a unique team code'
    );
  } catch (error) {
    return next(error);
  }
}

async function joinTeam(req, res, next) {
  try {
    const teamCode = normalizeTeamCode(req.body?.teamCode);
    const team = await Team.findOneAndUpdate(
      { $or: [{ teamCode }, { roomCode: teamCode }] },
      {
        $addToSet: { members: req.user._id },
        $set: { teamCode, roomCode: teamCode }
      },
      { new: true, runValidators: true }
    ).populate('members', '_id email displayName');

    if (!team) {
      throw new HttpError(404, 'TEAM_NOT_FOUND', 'Team not found');
    }

    return res.status(200).json({ team });
  } catch (error) {
    return next(error);
  }
}

async function getMyTeams(req, res, next) {
  try {
    const teams = await Team.find({ members: req.user._id })
      .select('name teamCode owner members createdAt updatedAt')
      .sort({ updatedAt: -1 })
      .lean();

    const currentUserId = req.user._id.toString();
    return res.status(200).json({
      teams: teams.map((team) => ({
        ...team,
        isOwner: team.owner.toString() === currentUserId
      }))
    });
  } catch (error) {
    return next(error);
  }
}

async function getTeamDashboard(req, res, next) {
  try {
    assertObjectId(req.params.teamId, 'Team ID');
    const team = await Team.findOne({
      _id: req.params.teamId,
      members: req.user._id
    })
      .select('name teamCode owner members createdAt updatedAt')
      .populate('members', '_id email displayName')
      .populate('owner', '_id email displayName')
      .lean();

    if (!team) {
      throw new HttpError(404, 'TEAM_NOT_FOUND', 'Team not found');
    }

    const snapshots = await Snapshot.find({ team: team._id })
      .select('-s3Key')
      .populate('owner', '_id email displayName')
      .sort({ timestamp: -1 })
      .lean();

    team.isOwner = team.owner._id.toString() === req.user._id.toString();

    return res.status(200).json({ team, snapshots });
  } catch (error) {
    return next(error);
  }
}

async function leaveTeam(req, res, next) {
  try {
    assertObjectId(req.params.teamId, 'Team ID');
    const team = await Team.findOne({
      _id: req.params.teamId,
      members: req.user._id
    }).select('_id name owner');

    if (!team) {
      throw new HttpError(404, 'TEAM_NOT_FOUND', 'Team not found');
    }
    if (team.owner.toString() === req.user._id.toString()) {
      throw new HttpError(
        409,
        'TEAM_OWNER_CANNOT_LEAVE',
        'The team owner cannot leave the team'
      );
    }

    await Team.updateOne(
      { _id: team._id },
      { $pull: { members: req.user._id } },
      { runValidators: true }
    );

    return res.status(200).json({
      message: 'You left the team',
      teamId: team._id
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createTeam,
  getMyTeams,
  getTeamDashboard,
  joinTeam,
  leaveTeam
};
