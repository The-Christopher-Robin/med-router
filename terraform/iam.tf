data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "task_execution" {
  name               = "med-router-${var.env}-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role_policy_attachment" "task_execution" {
  role       = aws_iam_role.task_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "task" {
  name               = "med-router-${var.env}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

# Minimum viable app perms: read the DB secret, write CloudWatch logs, and
# call KMS for envelope ops. Anything the app needs beyond this should be an
# explicit addition, not a catch-all wildcard.
data "aws_iam_policy_document" "task_inline" {
  statement {
    sid     = "ReadDbSecret"
    actions = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.db.arn]
  }

  statement {
    sid     = "CloudWatchLogs"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    resources = ["${aws_cloudwatch_log_group.svc.arn}:*"]
  }

  statement {
    sid     = "KmsEnvelope"
    actions = [
      "kms:GenerateDataKey",
      "kms:Decrypt",
    ]
    resources = [aws_kms_key.rds.arn]
  }
}

resource "aws_iam_role_policy" "task_inline" {
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task_inline.json
}
